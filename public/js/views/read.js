// Reader: your own texts and PDFs, with tap-to-look-up and word capture.

import * as store from '../lib/store.js';
import * as words from '../lib/words.js';
import * as ai from '../lib/ai.js';
import { h, icon, mount, button, field } from '../lib/dom.js';
import { toast, openDialog, confirmDialog, openMenu, popover, spinner } from '../lib/ui.js';
import { tokenize, paragraphs, sentenceAt, lookupKey, displayWord, countWords, normApos } from '../lib/french.js';
import { statusOf } from '../lib/srs.js';
import { formatDue, relTime, uuid, plural, pickFile, debounce } from '../lib/util.js';
import { loadVerbs } from '../lib/verbs-data.js';
import { describe, byInfinitive } from '../lib/lemma.js';
import { renderMarkdown } from '../lib/markdown.js';
import { extractText } from '../lib/pdf.js';
import { speak } from '../lib/speech.js';
import { pickWordsDialog } from './pickwords.js';

const BATCH = 40;
const ELIDED = {
  "l'": 'le or la, before a vowel', "d'": 'de', "j'": 'je', "qu'": 'que', "n'": 'ne', "s'": 'se, or si before il(s)',
  "c'": 'ce', "ç'": 'ce', "m'": 'me', "t'": 'te', "jusqu'": 'jusque', "lorsqu'": 'lorsque', "puisqu'": 'puisque', "quoiqu'": 'quoique', "presqu'": 'presque'
};
let textSize = 'm';

// ---------- Documents ----------

async function createDoc({ title, text, kind = 'text', pages = 0 }) {
  const id = uuid();
  const ok = await store.putDoc(id, text);
  if (!ok) throw new Error('There is not enough storage space to save this text.');
  store.update((s) => {
    s.docs.unshift({ id, title: title.slice(0, 200) || 'Untitled', kind, pages, chars: text.length, words: countWords(text), added: Date.now(), opened: null, pos: 0, summary: '' });
  }, 'docs');
  return id;
}

async function removeDoc(id) {
  await store.deleteDoc(id);
  store.update((s) => { s.docs = s.docs.filter((d) => d.id !== id); }, 'docs');
}

function renameDoc(doc) {
  const input = h('input', { class: 'input', value: doc.title, maxlength: '200' });
  openDialog({
    title: 'Rename',
    body: field('Title', input),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save', kind: 'primary', onClick: () => {
      const t = input.value.trim();
      if (!t) return false;
      store.update((s) => { const d = s.docs.find((x) => x.id === doc.id); if (d) d.title = t; }, 'docs');
      return true;
    } }]
  });
  setTimeout(() => input.select(), 30);
}

function newTextDialog(ctx) {
  const title = h('input', { class: 'input', maxlength: '200', placeholder: 'For example: Le Monde, 3 mars' });
  const text = h('textarea', { class: 'input input-fr', rows: '12', lang: 'fr', placeholder: 'Paste French text here: an article, a chapter, song lyrics you have the right to use, your own writing…' });
  openDialog({
    title: 'New text',
    wide: true,
    body: h('div', { class: 'stack' }, field('Title', title), field('Text', text)),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save and read', kind: 'primary', onClick: async () => {
      const body = text.value.trim();
      if (!body) { text.focus(); return false; }
      try {
        const id = await createDoc({ title: title.value.trim() || body.split(/\s+/).slice(0, 6).join(' '), text: body });
        ctx.navigate('read', { doc: id });
        return true;
      } catch (err) {
        toast(err.message, { kind: 'error' });
        return false;
      }
    } }]
  });
  setTimeout(() => text.focus(), 30);
}

async function importPdf(ctx) {
  const file = await pickFile('application/pdf,.pdf');
  if (!file) return;
  const progress = h('p', { class: 'small muted' }, 'Opening…');
  const dlg = openDialog({ title: `Reading ${file.name}`, body: h('div', { class: 'cluster' }, spinner(), progress) });
  try {
    const { text, pages } = await extractText(file, (p, n) => { progress.textContent = `Page ${p} of ${n}`; });
    const id = await createDoc({ title: file.name.replace(/\.pdf$/i, ''), text, kind: 'pdf', pages });
    dlg.close();
    ctx.navigate('read', { doc: id });
  } catch (err) {
    dlg.close();
    toast(err.message, { kind: 'error' });
  }
}

// ---------- Library ----------

function library(root, ctx) {
  const draw = () => {
    const docs = store.get().docs.slice().sort((a, b) => (b.opened || b.added) - (a.opened || a.added));
    mount(root, h('div', { class: 'page' },
      h('header', { class: 'page-head' },
        h('div', null, h('h1', null, 'Read'), h('p', null, 'Read French you care about. Tap a word to look it up and keep it with the sentence it came from.')),
        h('div', { class: 'cluster' },
          button('Open a PDF', { icon: 'file', onClick: () => importPdf(ctx) }),
          button('New text', { kind: 'primary', icon: 'plus', onClick: () => newTextDialog(ctx) }))),
      docs.length
        ? h('div', { class: 'library' }, docs.map((d) => {
            const more = button('', { kind: 'ghost', size: 'sm', icon: 'more', title: 'More', onClick: (e) => {
              e.stopPropagation();
              openMenu(more, [
                { label: 'Rename', icon: 'edit', onClick: () => renameDoc(d) },
                { label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
                  if (await confirmDialog({ title: `Delete "${d.title}"?`, message: 'The text is removed from this browser. Words you saved from it stay in your list.', confirm: 'Delete', danger: true })) {
                    await removeDoc(d.id);
                    toast('Text deleted.');
                  }
                } }
              ]);
            } });
            return h('div', { class: 'doc-row', tabindex: '0', onClick: () => ctx.navigate('read', { doc: d.id }), onKeydown: (e) => { if (e.key === 'Enter') ctx.navigate('read', { doc: d.id }); } },
              icon(d.kind === 'pdf' ? 'file' : 'read'),
              h('div', { class: 'grow' },
                h('div', { class: 'title', lang: 'fr' }, d.title),
                h('div', { class: 'small muted' }, [
                  d.words ? plural(d.words, 'word') : null,
                  d.pages ? plural(d.pages, 'page') : null,
                  d.opened ? `opened ${relTime(d.opened)}` : `added ${relTime(d.added)}`
                ].filter(Boolean).join(' · '))),
              more);
          }))
        : h('div', { class: 'empty' },
            h('h2', null, 'Nothing to read yet'),
            h('p', null, 'Paste an article or open a PDF. Texts stay in this browser.'),
            h('div', { class: 'cluster' },
              button('New text', { kind: 'primary', icon: 'plus', onClick: () => newTextDialog(ctx) }),
              button('Open a PDF', { icon: 'file', onClick: () => importPdf(ctx) })))));
  };
  draw();
  return store.on('docs', draw);
}

// ---------- Reader ----------

function dictLinks(word) {
  const q = encodeURIComponent(word);
  return h('div', { class: 'links' },
    h('a', { href: `https://www.wordreference.com/fren/${q}`, target: '_blank', rel: 'noopener noreferrer' }, 'WordReference'),
    h('a', { href: `https://context.reverso.net/translation/french-english/${q}`, target: '_blank', rel: 'noopener noreferrer' }, 'Reverso Context'),
    h('a', { href: `https://en.wiktionary.org/wiki/${q}#French`, target: '_blank', rel: 'noopener noreferrer' }, 'Wiktionary'));
}

function reader(root, doc, ctx) {
  let text = '';
  let paras = [];
  let rendered = 0;
  let verbData = null;
  let pop = null;
  let activeEl = null;
  const statusCache = new Map();
  const qa = [];

  const body = h('div', { class: 'reader-text', dataset: { size: textSize }, lang: 'fr' });
  const sentinel = h('div', { style: { height: '1px' } });
  const summaryBox = h('div');
  const stats = h('span', { class: 'small muted' });

  // Saved status of a token: a direct match, a plural or feminine form, or
  // a conjugated form of a saved verb.
  function match(token) {
    const key = lookupKey(token);
    if (statusCache.has(key)) return statusCache.get(key);
    const idx = words.index();
    let w = idx.get(key) || null;
    if (!w && key.length > 3) {
      for (const cut of [/s$/, /x$/, /e$/, /es$/]) {
        const k = key.replace(cut, '');
        if (k !== key && idx.has(k)) { w = idx.get(k); break; }
      }
    }
    if (!w && verbData && key.length > 1) {
      for (const g of byInfinitive(verbData.lemmatizer.lookup(normApos(token)))) {
        const v = idx.get(lookupKey(g.infinitive));
        if (v) { w = v; break; }
      }
    }
    statusCache.set(key, w);
    return w;
  }

  function tokenClass(t) {
    if (!t.w || t.elided) return '';
    const w = match(t.text);
    if (!w) return 'tok';
    const st = statusOf(w.card);
    return `tok k-${st === 'known' ? 'known' : st === 'review' ? 'review' : st === 'learning' ? 'learning' : 'new'}`;
  }

  // How many of the text's different words are in the list, counting
  // conjugated and plural forms the same way the underlines do.
  function updateStats() {
    const seen = new Set();
    let saved = 0;
    for (const t of tokenize(text.slice(0, 200000))) {
      if (!t.w || t.elided) continue;
      const k = lookupKey(t.text);
      if (k.length < 2 || seen.has(k)) continue;
      seen.add(k);
      if (match(t.text)) saved++;
    }
    stats.textContent = `${plural(countWords(text), 'word')}; ${saved} of ${seen.size} different words are in your list.`;
  }

  function renderParagraph(text, pIndex) {
    const tokens = tokenize(text);
    const p = h('p', { dataset: { p: String(pIndex) } });
    tokens.forEach((t, i) => {
      if (!t.w) { p.append(t.text); return; }
      p.append(h('span', { class: t.elided ? 'tok' : tokenClass(t), dataset: { i: String(i) } }, t.text));
    });
    p._tokens = tokens;
    return p;
  }

  function renderMore(upTo = rendered + BATCH) {
    const end = Math.min(paras.length, upTo);
    const frag = document.createDocumentFragment();
    for (let i = rendered; i < end; i++) frag.append(renderParagraph(paras[i], i));
    body.insertBefore(frag, sentinel);
    rendered = end;
    sentinel.hidden = rendered >= paras.length;
  }

  function refreshClasses() {
    statusCache.clear();
    for (const p of body.querySelectorAll('p')) {
      const tokens = p._tokens;
      for (const span of p.querySelectorAll('span[data-i]')) {
        const t = tokens[Number(span.dataset.i)];
        if (t && !t.elided) span.className = tokenClass(t) + (span === activeEl ? ' active' : '');
      }
    }
  }

  function closePop() {
    pop?.close();
    pop = null;
  }

  function openForm(prefill) {
    closePop();
    import('./wordform.js').then(({ openWordForm }) => openWordForm(null, { origin: 'reader', ...prefill }));
  }

  function showWord(span) {
    const p = span.closest('p');
    const tokens = p._tokens;
    const i = Number(span.dataset.i);
    const surface = tokens[i].text;
    const sentence = sentenceAt(tokens, i);
    activeEl?.classList.remove('active');
    activeEl = span;
    span.classList.add('active');

    const content = h('div');
    const head = h('div', { class: 'head' },
      h('span', { class: 'word grow', lang: 'fr' }, surface),
      button('', { kind: 'ghost', size: 'sm', icon: 'sound', title: 'Listen', onClick: () => speak(surface) }));
    content.append(head);

    const lowered = normApos(surface).toLowerCase();
    if (tokens[i].elided && ELIDED[lowered]) {
      content.append(h('p', { class: 'row muted' }, `Short for ${ELIDED[lowered]}.`));
    } else {
      const saved = match(surface);
      const readings = verbData ? byInfinitive(verbData.lemmatizer.lookup(normApos(surface))) : [];
      if (saved) {
        const st = statusOf(saved.card);
        content.append(
          h('div', { class: 'row' }, h('strong', { class: 'fr', lang: 'fr' }, displayWord(saved)), saved.target ? ` · ${saved.target}` : ''),
          h('div', { class: 'row small muted' }, `In your words, ${{ new: 'new', learning: 'learning', review: 'reviewing', known: 'known' }[st]}${st !== 'new' ? `, next review ${formatDue(saved.card.due)}` : ''}.`));
      }
      if (readings.length) {
        content.append(h('div', { class: 'row small' }, readings.slice(0, 2).map((g, k) => [k ? ' Or ' : '',
          'Form of ', h('a', { href: `#/verbs?v=${encodeURIComponent(g.infinitive)}` }, g.infinitive), ` (${g.readings.slice(0, 2).map(describe).join('; ')}).`])));
      }
      const lemma = readings[0]?.infinitive;
      const actions = h('div', { class: 'actions' });
      if (saved) {
        actions.append(button('Edit', { size: 'sm', icon: 'edit', onClick: () => { closePop(); import('./wordform.js').then(({ openWordForm }) => openWordForm(saved)); } }));
      } else {
        actions.append(button(lemma ? `Add ${lemma}` : 'Add to words', { size: 'sm', kind: 'primary', icon: 'plus', onClick: () => openForm({ source: lemma || lowered, example: sentence, context: sentence, pos: lemma ? 'verb' : '' }) }));
      }
      if (ai.ready()) {
        const out = h('div', { class: 'ai-out row' });
        actions.append(button('Explain', { size: 'sm', icon: 'tutor', onClick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          mount(out, h('span', { class: 'cluster small muted' }, spinner(), 'Asking…'));
          pop?.reposition();
          try {
            const d = await ai.wordDetails(surface, sentence);
            mount(out,
              h('div', null, h('strong', { lang: 'fr' }, d.source || surface), d.target ? ` · ${d.target}` : ''),
              d.explanation ? h('div', { class: 'small', style: { marginTop: '4px' } }, d.explanation) : null,
              !saved && !words.findByText(d.source || '') ? h('div', { style: { marginTop: '8px' } }, button('Add with these details', { size: 'sm', kind: 'primary', onClick: () => {
                const { word, duplicate } = words.add({ source: d.source || lowered, target: d.target, pos: d.pos, gender: d.gender, example: sentence, notes: d.notes }, { origin: 'reader' });
                toast(duplicate ? `${displayWord(word)} is already in your words.` : `Added ${displayWord(word)}.`);
                closePop();
              } })) : null);
          } catch (err) {
            mount(out, h('span', { class: 'small', style: { color: 'var(--red)' } }, err.message));
          }
          btn.disabled = false;
          pop?.reposition();
        } }));
        content.append(actions, out);
      } else {
        content.append(actions);
      }
    }
    content.append(
      h('div', { class: 'row small' }, h('button', { class: 'link-btn', type: 'button', onClick: () => speak(sentence) }, 'Listen to the sentence')),
      dictLinks(lowered.replace(/'$/, '')));

    closePop();
    pop = popover(span.getBoundingClientRect(), content, { onClose: () => { span.classList.remove('active'); if (activeEl === span) activeEl = null; } });
  }

  function showSelection(sel) {
    const phrase = sel.toString().replace(/\s+/g, ' ').trim();
    if (!phrase || phrase.split(' ').length < 2 || phrase.length > 200) return false;
    const range = sel.getRangeAt(0);
    const p = range.startContainer.parentElement?.closest('p');
    let sentence = phrase;
    if (p?._tokens) {
      const span = range.startContainer.parentElement.closest('span[data-i]');
      if (span) sentence = sentenceAt(p._tokens, Number(span.dataset.i));
    }
    const content = h('div', null,
      h('div', { class: 'head' }, h('span', { class: 'word grow', lang: 'fr' }, phrase),
        button('', { kind: 'ghost', size: 'sm', icon: 'sound', title: 'Listen', onClick: () => speak(phrase) })),
      h('div', { class: 'actions' },
        button('Add phrase', { size: 'sm', kind: 'primary', icon: 'plus', onClick: () => openForm({ source: phrase, example: sentence !== phrase ? sentence : '', context: sentence, pos: 'phrase' }) })),
      dictLinks(phrase));
    closePop();
    pop = popover(range.getBoundingClientRect(), content);
    return true;
  }

  body.addEventListener('click', (e) => {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && showSelection(sel)) return;
    const span = e.target.closest('span[data-i]');
    if (span) showWord(span);
  });

  const savePos = debounce(() => {
    const ps = body.querySelectorAll('p');
    for (const p of ps) {
      if (p.getBoundingClientRect().bottom > 90) {
        const pos = Number(p.dataset.p);
        store.update((s) => { const d = s.docs.find((x) => x.id === doc.id); if (d) d.pos = pos; }, 'reading');
        break;
      }
    }
  }, 400);
  window.addEventListener('scroll', savePos, { passive: true });

  const observer = new IntersectionObserver((entries) => {
    if (entries.some((en) => en.isIntersecting) && rendered < paras.length) renderMore();
  }, { rootMargin: '600px' });

  function drawSummary() {
    const d = store.get().docs.find((x) => x.id === doc.id);
    if (!d?.summary) { mount(summaryBox); return; }
    const box = h('div', { class: 'msg assistant small' });
    box.innerHTML = renderMarkdown(d.summary);
    mount(summaryBox, h('details', { class: 'notice', style: { display: 'block', marginBottom: '20px' }, open: true },
      h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, 'Summary'), box));
  }

  async function summarize(btn) {
    btn.disabled = true;
    const box = h('div', { class: 'msg assistant small' }, h('span', { class: 'cluster muted' }, spinner(), 'Summarizing…'));
    mount(summaryBox, h('div', { class: 'notice', style: { display: 'block', marginBottom: '20px' } }, h('strong', null, 'Summary'), box));
    try {
      const out = await ai.summarize(text, (full) => { box.innerHTML = renderMarkdown(full); });
      store.update((s) => { const d = s.docs.find((x) => x.id === doc.id); if (d) d.summary = out; }, 'docs');
      drawSummary();
    } catch (err) {
      mount(summaryBox, h('div', { class: 'notice error', style: { marginBottom: '20px' } }, h('p', null, err.message)));
    }
    btn.disabled = false;
  }

  function askDialog() {
    const log = h('div', { class: 'stack' });
    const drawLog = () => mount(log, qa.length ? qa.map((m) => {
      if (m.role === 'user') return h('div', { class: 'msg user', lang: 'fr' }, m.content);
      const el = h('div', { class: 'msg assistant' });
      el.innerHTML = renderMarkdown(m.content);
      return el;
    }) : h('p', { class: 'small muted' }, 'Ask about the meaning, the grammar of a passage, or anything the text says.'));
    drawLog();
    const input = h('textarea', { class: 'input', rows: '2', lang: 'fr', placeholder: 'What does the second paragraph say about…?' });
    const send = async () => {
      const q = input.value.trim();
      if (!q) return;
      input.value = '';
      qa.push({ role: 'user', content: q });
      const live = { role: 'assistant', content: '…' };
      qa.push(live);
      drawLog();
      try {
        live.content = await ai.askAboutText(q, text, (full) => { live.content = full; drawLog(); });
      } catch (err) {
        live.content = err.message;
      }
      drawLog();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    openDialog({ title: 'Ask about this text', wide: true, body: h('div', { class: 'stack' }, log, input),
      actions: [{ label: 'Close', kind: 'ghost' }, { label: 'Ask', kind: 'primary', onClick: () => { send(); return false; } }] });
    setTimeout(() => input.focus(), 30);
  }

  async function findWords(btn) {
    btn.disabled = true;
    try {
      const rows = await ai.extractWords(text, 15);
      if (!rows.length) toast('No new words found.');
      else pickWordsDialog(rows, { title: 'Words to learn from this text', origin: 'reader', intro: 'Suggested for your level. Words you already have are greyed out.' });
    } catch (err) {
      toast(err.message, { kind: 'error' });
    }
    btn.disabled = false;
  }

  function bar() {
    const d = store.get().docs.find((x) => x.id === doc.id) || doc;
    const sizeBtn = (s, label, title) => h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-pressed': String(textSize === s), title, onClick: () => { textSize = s; body.dataset.size = s; } }, label);
    const more = button('', { kind: 'ghost', size: 'sm', icon: 'more', title: 'More', onClick: () => openMenu(more, [
      { label: 'Rename', icon: 'edit', onClick: () => renameDoc(d) },
      { label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
        if (await confirmDialog({ title: `Delete "${d.title}"?`, message: 'The text is removed from this browser. Words you saved from it stay in your list.', confirm: 'Delete', danger: true })) {
          await removeDoc(d.id);
          ctx.navigate('read');
        }
      } }
    ]) });
    const assistant = ai.ready() ? [
      button(d.summary ? 'Summarize again' : 'Summarize', { size: 'sm', icon: 'tutor', onClick: (e) => summarize(e.currentTarget) }),
      button('Ask', { size: 'sm', onClick: askDialog }),
      button('Find words to learn', { size: 'sm', onClick: (e) => findWords(e.currentTarget) })
    ] : [];
    return h('div', { class: 'reader-bar' },
      h('a', { class: 'btn btn-ghost btn-sm', href: '#/read' }, icon('back'), 'Library'),
      h('strong', { class: 'grow', lang: 'fr', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, d.title),
      sizeBtn('s', 'A−', 'Smaller text'), sizeBtn('m', 'A', 'Normal text'), sizeBtn('l', 'A+', 'Larger text'),
      assistant,
      more);
  }

  const top = h('div');
  const legend = h('div', { class: 'small muted', style: { margin: '-4px 0 18px', textAlign: 'center' } },
    'Tap a word to look it up. Select several words to save a phrase. Underlined: ',
    h('span', { class: 'tok k-new' }, 'new'), ', ', h('span', { class: 'tok k-learning' }, 'learning'), ', ', h('span', { class: 'tok k-review' }, 'reviewing'), '. ', stats);

  mount(root, h('div', { class: 'page' }, top, legend, summaryBox, body));
  mount(top, bar());
  body.append(sentinel);
  mount(body, h('p', { class: 'muted' }, 'Loading…'));

  Promise.all([store.getDoc(doc.id), loadVerbs()]).then(([t, vd]) => {
    verbData = vd;
    if (typeof t !== 'string') {
      mount(body, h('div', { class: 'empty' }, h('h2', null, 'This text is missing'), h('p', null, 'Its content was not found in this browser. It may have been cleared with the site data.')));
      return;
    }
    text = t;
    paras = paragraphs(text);
    mount(body, sentinel);
    rendered = 0;
    const startAt = Math.min(doc.pos || 0, paras.length - 1);
    renderMore(Math.max(BATCH, startAt + 10));
    observer.observe(sentinel);
    if (startAt > 0) requestAnimationFrame(() => body.querySelector(`p[data-p="${startAt}"]`)?.scrollIntoView({ block: 'start' }));
    updateStats();
    drawSummary();
    store.update((s) => { const d = s.docs.find((x) => x.id === doc.id); if (d) d.opened = Date.now(); }, 'reading');
  });

  const offWords = store.on('words', () => { refreshClasses(); if (text) updateStats(); });
  const offDocs = store.on('docs', () => mount(top, bar()));
  return () => {
    offWords();
    offDocs();
    observer.disconnect();
    window.removeEventListener('scroll', savePos);
    closePop();
  };
}

export function render(root, params, ctx) {
  if (params.new) {
    history.replaceState(null, '', '#/read');
    const off = library(root, ctx);
    newTextDialog(ctx);
    return off;
  }
  if (params.doc) {
    const doc = store.get().docs.find((d) => d.id === params.doc);
    if (doc) return reader(root, doc, ctx);
  }
  return library(root, ctx);
}
