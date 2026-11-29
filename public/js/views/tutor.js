// Tutor: chat with the learner's own assistant provider.

import * as store from '../lib/store.js';
import * as words from '../lib/words.js';
import * as ai from '../lib/ai.js';
import { h, mount, button, accentBar } from '../lib/dom.js';
import { toast, confirmDialog } from '../lib/ui.js';
import { renderMarkdown } from '../lib/markdown.js';
import { uuid } from '../lib/util.js';
import { statusOf } from '../lib/srs.js';
import { speak } from '../lib/speech.js';
import { pickWordsDialog } from './pickwords.js';

const HISTORY_FOR_MODEL = 20;

function studyingWords() {
  return words.all().filter((w) => ['new', 'learning', 'review'].includes(statusOf(w.card)) && (!w.lang || w.lang === 'fr'))
    .slice(0, 30).map((w) => w.source);
}

export function render(root, params, ctx) {
  let controller = null;
  let streaming = null; // { el, text }
  let errorBox = null;

  const msgs = h('div', { class: 'msgs', 'aria-live': 'polite' });
  const input = h('textarea', { rows: '1', placeholder: 'Write a question, or some French to check', 'aria-label': 'Message', lang: 'fr', spellcheck: 'true' });
  const sendBtn = button('', { kind: 'primary', icon: 'send', title: 'Send (Enter)', onClick: () => send() });
  const stopBtn = button('Stop', { icon: 'stop', onClick: () => controller?.abort() });
  stopBtn.hidden = true;
  const modeSeg = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Tutor mode' });
  const head = h('header', { class: 'page-head' });

  const state = () => store.get().chat;

  function drawHead() {
    const c = ai.active();
    mount(head,
      h('div', null, h('h1', null, 'Tutor'),
        h('p', null, c ? `Using ${c.def.name}, ${c.model}.` : 'Connect an assistant provider in Settings to use the tutor.')),
      h('div', { class: 'cluster' }, modeSeg,
        button('Clear', { kind: 'ghost', icon: 'trash', onClick: async () => {
          if (!state().messages.length) return;
          const ok = await confirmDialog({ title: 'Clear the conversation?', message: 'The messages are deleted from this browser.', confirm: 'Clear', danger: true });
          if (ok) { store.update((s) => { s.chat.messages = []; }, 'chat'); drawMessages(); }
        } })));
    mount(modeSeg, Object.entries(ai.TUTOR_MODES).map(([id, m]) => h('button', {
      type: 'button', title: m.hint, 'aria-pressed': String(state().mode === id),
      onClick: () => { store.update((s) => { s.chat.mode = id; }, 'chat'); drawHead(); drawMessages(); }
    }, m.label)));
  }

  function messageEl(m) {
    if (m.role === 'user') return h('div', { class: 'msg user', lang: 'fr' }, m.content);
    const body = h('div', { class: 'msg assistant' });
    body.innerHTML = renderMarkdown(m.content);
    const tools = h('div', { class: 'msg-tools' },
      button('', { kind: 'ghost', size: 'sm', icon: 'copy', title: 'Copy', onClick: async () => {
        try { await navigator.clipboard.writeText(m.content); toast('Copied.'); } catch { toast('Copying is blocked in this browser.', { kind: 'error' }); }
      } }),
      button('', { kind: 'ghost', size: 'sm', icon: 'sound', title: 'Read aloud', onClick: () => speak(m.content.replace(/[*_`#>]/g, '')) }),
      button('Save words', { kind: 'ghost', size: 'sm', icon: 'plus', title: 'Find words in this reply to add to your list', onClick: (e) => saveWords(m, e.currentTarget) }));
    return h('div', null, body, tools);
  }

  async function saveWords(m, btn) {
    btn.disabled = true;
    try {
      const rows = await ai.extractWords(m.content, 12);
      if (!rows.length) { toast('No new words found in this reply.'); return; }
      pickWordsDialog(rows, { title: 'Words from the tutor', origin: 'tutor', intro: 'Choose the words to add. Words you already have are greyed out.' });
    } catch (err) {
      toast(err.message, { kind: 'error' });
    } finally {
      btn.disabled = false;
    }
  }

  function empty() {
    const mode = ai.TUTOR_MODES[state().mode] || ai.TUTOR_MODES.ask;
    return h('div', { class: 'empty', style: { paddingTop: '8px' } },
      h('p', null, mode.hint + '.'),
      h('div', { class: 'starters' }, mode.starters.map((t) => h('button', { type: 'button', lang: 'fr', onClick: () => { input.value = t; autosize(); input.focus(); } }, t))));
  }

  function drawMessages() {
    const list = state().messages;
    mount(msgs, list.length ? list.map(messageEl) : empty());
    if (streaming) msgs.append(streaming.el);
    if (errorBox) msgs.append(errorBox);
    window.scrollTo({ top: document.body.scrollHeight });
  }

  function autosize() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(220, input.scrollHeight)}px`;
  }

  async function send(retryText) {
    const text = (retryText ?? input.value).trim();
    if (!text || streaming) return;
    if (!ai.ready()) {
      toast('Connect an assistant provider in Settings first.', { kind: 'error', action: { label: 'Settings', onClick: () => ctx.navigate('settings', { section: 'assistant' }) } });
      return;
    }
    errorBox = null;
    if (retryText == null) {
      input.value = '';
      autosize();
      store.update((s) => {
        s.chat.messages.push({ id: uuid(), role: 'user', content: text, ts: Date.now() });
        if (s.chat.messages.length > 200) s.chat.messages.splice(0, s.chat.messages.length - 200);
      }, 'chat');
    }
    const mode = ai.TUTOR_MODES[state().mode] || ai.TUTOR_MODES.ask;
    const history = state().messages.slice(-HISTORY_FOR_MODEL).map((m) => ({ role: m.role, content: m.content }));
    const messages = [{ role: 'system', content: mode.system(studyingWords()) }, ...history];

    const live = h('div', { class: 'msg assistant' }, h('span', { class: 'typing-dots', 'aria-label': 'Writing' }, h('span'), h('span'), h('span')));
    streaming = { el: live, text: '' };
    drawMessages();
    controller = new AbortController();
    sendBtn.hidden = true;
    stopBtn.hidden = false;
    try {
      const reply = await ai.chat(messages, {
        signal: controller.signal,
        onDelta: (full) => { streaming.text = full; live.innerHTML = renderMarkdown(full); }
      });
      if (reply) store.update((s) => { s.chat.messages.push({ id: uuid(), role: 'assistant', content: reply, ts: Date.now() }); }, 'chat');
    } catch (err) {
      if (err.name === 'AbortError') {
        if (streaming.text) store.update((s) => { s.chat.messages.push({ id: uuid(), role: 'assistant', content: `${streaming.text}\n\n(stopped)`, ts: Date.now() }); }, 'chat');
      } else {
        errorBox = h('div', { class: 'notice error' }, h('p', { class: 'grow' }, err.message),
          button('Try again', { size: 'sm', icon: 'refresh', onClick: () => send(text) }),
          err.code === 'AUTH' || err.code === 'MODEL' || err.code === 'NO_PROVIDER'
            ? h('a', { class: 'btn btn-sm', href: '#/settings?section=assistant' }, 'Settings') : null);
      }
    } finally {
      streaming = null;
      controller = null;
      sendBtn.hidden = false;
      stopBtn.hidden = true;
      drawMessages();
      input.focus();
    }
  }

  input.addEventListener('input', autosize);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });

  mount(root, h('div', { class: 'page-narrow chat' },
    head,
    ai.ready() ? null : h('div', { class: 'notice', style: { marginBottom: '20px' } },
      h('p', { class: 'grow' }, 'The tutor uses your own API key from OpenAI, Anthropic, Google, Mistral, Groq or OpenRouter, or a model running on your computer. Messages go straight from this browser to that provider.'),
      h('a', { class: 'btn btn-primary btn-sm', href: '#/settings?section=assistant' }, 'Connect')),
    msgs,
    h('div', { class: 'composer' },
      h('div', { class: 'field' },
        h('div', { class: 'composer-box' }, input, sendBtn, stopBtn),
        Object.assign(accentBar(input), { className: 'accents always' })),
      h('div', { class: 'tiny muted', style: { marginTop: '6px' } }, 'Enter sends, Shift+Enter starts a new line. The tutor can make mistakes; check anything important.'))));

  drawHead();
  drawMessages();
  if (params.ask) {
    input.value = params.ask;
    history.replaceState(null, '', '#/tutor');
    autosize();
  }
  input.focus();

  return () => controller?.abort();
}
