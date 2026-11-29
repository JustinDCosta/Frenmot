// Review session: shows due cards one at a time and schedules them.

import * as store from '../lib/store.js';
import * as words from '../lib/words.js';
import { h, icon, mount, button, accentBar } from '../lib/dom.js';
import { toast } from '../lib/ui.js';
import { Session, schedule, preview, GRADES } from '../lib/srs.js';
import { touchDay, introducedToday } from '../lib/stats.js';
import { dayKey, formatInterval, formatDue, relTime, plural, MINUTE } from '../lib/util.js';
import { displayWord, checkAnswer } from '../lib/french.js';
import { speak } from '../lib/speech.js';
import { POS_LABELS, openWordForm } from './wordform.js';

function hash(str) {
  let x = 0;
  for (let i = 0; i < str.length; i++) x = (x * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(x);
}

/** Which way to ask this card: French first or English first. */
function directionFor(word, cfg) {
  if (!word.target) return 'fr-en';
  if (cfg.direction === 'both') return hash(word.id + word.card.reps) % 2 ? 'en-fr' : 'fr-en';
  return cfg.direction;
}

function nounInfo(word) {
  const bits = [];
  if (word.pos) bits.push(POS_LABELS[word.pos].toLowerCase());
  return bits.join(', ');
}

export function render(root, _params, ctx) {
  const s = store.get();
  const cfg = s.settings.review;
  const session = new Session(words.all(), cfg, Date.now(), introducedToday(s));
  const history = [];
  const started = Date.now();
  let current = null; // { id, kind, dir, revealed, typed }
  let answered = 0;
  let remembered = 0;
  let waitTimer = null;

  const page = h('div', { class: 'session' });
  mount(root, page);

  function counts() {
    const c = session.counts();
    const cls = (kind) => (current?.kind === kind ? ' now' : '');
    return h('div', { class: 'session-counts', 'aria-label': `${c.fresh} new, ${c.learning} learning, ${c.review} to review` },
      h('span', { class: `c-new${cls('new')}`, title: 'New' }, String(c.fresh)),
      h('span', { class: `c-learn${cls('learning')}`, title: 'Learning' }, String(c.learning)),
      h('span', { class: `c-rev${cls('review')}`, title: 'Review' }, String(c.review)));
  }

  function top() {
    return h('div', { class: 'session-top' },
      h('a', { class: 'btn btn-ghost btn-sm', href: '#/today' }, icon('back'), 'Today'),
      counts(),
      button('Undo', { kind: 'ghost', size: 'sm', icon: 'undo', title: 'Undo the last answer (u)', attrs: { disabled: !history.length }, onClick: undo }));
  }

  function record(word, kind, grade, card) {
    const key = dayKey();
    store.update((st) => {
      const w = st.words.find((x) => x.id === word.id);
      if (w) w.card = card;
      const day = touchDay(st, key);
      day.r += 1;
      if (grade >= 1) day.c += 1;
      if (kind === 'new') day.n += 1;
      st.stats.lifetimeReviews += 1;
      if (grade >= 1) st.stats.lifetimeCorrect += 1;
    }, 'progress');
    return key;
  }

  function answer(grade) {
    if (!current?.revealed) return;
    const word = words.find(current.id);
    if (!word) { next(); return; }
    const prev = word.card;
    const card = schedule(prev, grade, cfg, Date.now());
    const key = record(word, current.kind, grade, card);
    history.push({ id: word.id, prev, kind: current.kind, grade, key });
    session.answer(word.id, current.kind, card);
    answered++;
    if (grade >= 1) remembered++;
    next();
  }

  function undo() {
    const last = history.pop();
    if (!last) return;
    store.update((st) => {
      const w = st.words.find((x) => x.id === last.id);
      if (w) w.card = last.prev;
      const day = touchDay(st, last.key);
      day.r = Math.max(0, day.r - 1);
      if (last.grade >= 1) day.c = Math.max(0, day.c - 1);
      if (last.kind === 'new') day.n = Math.max(0, day.n - 1);
      st.stats.lifetimeReviews = Math.max(0, st.stats.lifetimeReviews - 1);
      if (last.grade >= 1) st.stats.lifetimeCorrect = Math.max(0, st.stats.lifetimeCorrect - 1);
    }, 'progress');
    session.undo();
    answered = Math.max(0, answered - 1);
    if (last.grade >= 1) remembered = Math.max(0, remembered - 1);
    const word = words.find(last.id);
    current = { id: last.id, kind: last.kind, dir: directionFor({ ...word, card: last.prev }, cfg), revealed: false };
    draw();
  }

  function next() {
    clearTimeout(waitTimer);
    const n = session.next(Date.now());
    if (!n) { current = null; done(); return; }
    const word = words.find(n.id);
    if (!word) { session.answer(n.id, n.kind, null); next(); return; }
    current = { id: n.id, kind: n.kind, dir: directionFor(word, cfg), revealed: false, typed: null };
    draw();
    if (cfg.autoplay && current.dir === 'fr-en') speak(word.source, { lang: word.lang || 'fr' });
  }

  function reveal(typedValue) {
    if (!current || current.revealed) return;
    const word = words.find(current.id);
    if (typedValue != null) {
      const expected = current.dir === 'fr-en' ? word.target : word.source;
      const result = expected ? checkAnswer(typedValue, expected, { lang: current.dir === 'fr-en' ? 'en' : 'fr', strictAccents: s.settings.practice.strictAccents }) : null;
      current.typed = { value: typedValue, result };
    }
    current.revealed = true;
    draw();
    if (cfg.autoplay && current.dir === 'en-fr') speak(word.source, { lang: word.lang || 'fr' });
  }

  function cardFace(word) {
    const frFirst = current.dir === 'fr-en';
    const info = nounInfo(word);
    const face = h('div', { class: 'cardface', 'aria-live': 'polite' });
    face.append(
      frFirst
        ? h('div', { class: 'prompt', lang: word.lang || 'fr' }, displayWord(word))
        : h('div', { class: 'prompt en' }, word.target),
      h('div', { class: 'sub' }, frFirst ? info : `in French${info ? `, ${info}` : ''}`));

    if (!current.revealed && cfg.typeAnswer && (frFirst ? word.target : true)) {
      const input = h('input', { class: `input input-lg${frFirst ? '' : ' input-fr'}`, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Your answer', lang: frFirst ? 'en' : 'fr', placeholder: frFirst ? 'Type the English' : 'Type the French' });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); reveal(input.value); }
      });
      face.append(h('div', { class: 'field', style: { width: '100%', maxWidth: '420px', marginTop: '14px' } }, input, frFirst ? null : Object.assign(accentBar(input), { className: 'accents always' })));
      setTimeout(() => input.focus(), 20);
    }

    if (current.revealed) {
      const ans = h('div', { class: 'answer' });
      if (current.typed) {
        const r = current.typed.result;
        const ok = r?.ok;
        ans.append(h('div', { class: `typed ${ok ? 'ok' : 'bad'}` }, current.typed.value || '(blank)'));
        if (r?.accents) ans.append(h('div', { class: 'small muted' }, ok ? 'Right word, check the accents.' : 'Right letters, wrong accents.'));
        if (r?.typo) ans.append(h('div', { class: 'small muted' }, 'Close. Check the spelling.'));
      }
      ans.append(frFirst
        ? h('div', { class: 'main en' }, word.target || h('span', { class: 'muted' }, 'No translation yet'))
        : h('div', { class: 'main', lang: word.lang || 'fr' }, displayWord(word)));
      if (word.example) {
        ans.append(h('div', { class: 'example', lang: word.lang || 'fr' }, word.example, ' ',
          h('button', { class: 'btn btn-ghost btn-sm btn-icon', type: 'button', title: 'Play the example', onClick: () => speak(word.example, { lang: word.lang || 'fr' }) }, icon('sound'))));
      }
      if (word.notes) ans.append(h('div', { class: 'notes' }, word.notes));
      face.append(ans);
    }
    return face;
  }

  function grades(word) {
    const delays = preview(word.card, cfg, Date.now());
    let suggest = null;
    if (current.typed?.result) suggest = current.typed.result.ok ? (current.typed.result.exact ? 2 : 1) : 0;
    const row = h('div', { class: 'grades', role: 'group', 'aria-label': 'How well did you remember?' },
      GRADES.map((label, g) => h('button', {
        class: 'grade', type: 'button', dataset: { g: String(g) },
        title: `${label} (${g + 1})`,
        onClick: () => answer(g)
      }, h('b', null, label), h('span', null, formatInterval(delays[g])))));
    if (suggest != null) setTimeout(() => row.children[suggest]?.focus(), 20);
    return row;
  }

  function draw() {
    const word = words.find(current.id);
    if (!word) { next(); return; }
    const say = () => speak(word.source, { lang: word.lang || 'fr' });
    mount(page,
      top(),
      cardFace(word),
      current.revealed
        ? grades(word)
        : h('div', { class: 'reveal-row' },
            cfg.typeAnswer && (current.dir === 'en-fr' || word.target)
              ? button('Check', { kind: 'primary', size: 'lg', onClick: () => reveal(page.querySelector('.cardface input')?.value ?? '') })
              : button('Show answer', { kind: 'primary', size: 'lg', onClick: () => reveal() })),
      h('div', { class: 'session-foot' },
        h('span', null, current.kind === 'new' ? 'New card' : current.kind === 'learning' ? 'Learning' : (word.card.last ? `Last seen ${relTime(word.card.last)}` : 'Review')),
        h('span', { class: 'cluster' },
          h('button', { class: 'link-btn', type: 'button', onClick: say }, 'Play (s)'),
          h('button', { class: 'link-btn', type: 'button', onClick: () => edit(word) }, 'Edit (e)'))));
  }

  function edit(word) {
    openWordForm(word, {}, { onSaved: () => draw() });
  }

  function learnMoreButton() {
    const st = store.get();
    const waitingNew = st.words.filter((w) => w.card.state === 'new').length;
    if (!waitingNew) return null;
    const extra = Math.min(10, waitingNew);
    return button(`Learn ${plural(extra, 'more new word')} today`, { onClick: () => {
      store.update((x) => { touchDay(x, dayKey()).x = (touchDay(x, dayKey()).x || 0) + extra; }, 'progress');
      ctx.navigate('review');
    } });
  }

  function done() {
    const minutes = Math.max(1, Math.round((Date.now() - started) / MINUTE));
    const waitingDue = session.nextWaitingDue();
    if (waitingDue) {
      clearTimeout(waitTimer);
      waitTimer = setTimeout(() => { if (session.next(Date.now())) next(); }, Math.max(1000, waitingDue - Date.now() - 20 * MINUTE + 1000));
    }
    const nothingAtAll = answered === 0;
    mount(page,
      h('div', { class: 'session-top' }, h('a', { class: 'btn btn-ghost btn-sm', href: '#/today' }, icon('back'), 'Today'), h('span'), h('span')),
      h('div', { class: 'done-block stack', style: { alignItems: 'center' } },
        h('div', { class: 'big' }, nothingAtAll ? 'Nothing due' : 'Done for now'),
        nothingAtAll
          ? h('p', { class: 'muted' }, store.get().words.length ? 'You have no cards waiting. Come back later, practise, or add new words.' : 'Add some words first, then come back to review them.')
          : h('p', null, `${plural(answered, 'card')} in ${plural(minutes, 'minute')}. You remembered ${Math.round((remembered / answered) * 100)}%.`),
        waitingDue ? h('p', { class: 'muted' }, `${plural(session.counts().learning, 'card')} you missed will come back ${formatDue(waitingDue)}. Keep this page open or return then.`) : null,
        h('div', { class: 'cluster', style: { justifyContent: 'center', marginTop: '8px' } },
          h('a', { class: 'btn btn-primary', href: '#/today' }, 'Back to Today'),
          ctx.has('practice') ? h('a', { class: 'btn', href: '#/practice' }, 'Practise') : null,
          !store.get().words.length && ctx.has('words') ? h('a', { class: 'btn', href: '#/words?add=1' }, 'Add words') : null,
          learnMoreButton())));
  }

  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (!current) return;
    if (typing) return;
    const word = words.find(current.id);
    // Space and Enter on a focused button (a suggested grade, a link) keep
    // their normal meaning.
    const onButton = e.target.closest?.('button, a');
    if ((e.key === ' ' || e.key === 'Enter') && onButton) return;
    if (!current.revealed && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); reveal(cfg.typeAnswer ? page.querySelector('.cardface input')?.value ?? '' : undefined); return; }
    if (current.revealed && ['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); answer(Number(e.key) - 1); return; }
    if (current.revealed && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); answer(2); return; }
    if (e.key === 'u') { e.preventDefault(); undo(); }
    else if (e.key === 'e' && word) { e.preventDefault(); edit(word); }
    else if (e.key === 's' && word) { e.preventDefault(); speak(word.source, { lang: word.lang || 'fr' }); }
    else if (e.key === 'Escape') { ctx.navigate('today'); }
  };
  document.addEventListener('keydown', onKey);

  next();

  return () => {
    document.removeEventListener('keydown', onKey);
    clearTimeout(waitTimer);
    if (answered) toast(`Reviewed ${plural(answered, 'card')}.`);
  };
}
