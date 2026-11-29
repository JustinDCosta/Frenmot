// Practice drills. They do not change review scheduling; answers count
// toward the day's activity and streak.

import * as store from '../lib/store.js';
import * as words from '../lib/words.js';
import { h, icon, mount, button, accentBar } from '../lib/dom.js';
import { toast } from '../lib/ui.js';
import { statusOf, isDue } from '../lib/srs.js';
import { touchDay } from '../lib/stats.js';
import { DAY, shuffle, plural, dayKey } from '../lib/util.js';
import { displayWord, article, checkAnswer, fold, findInSentence } from '../lib/french.js';
import { impliedGender } from '../lib/importers.js';
import { conjugate, pronounParts, allForms, TENSES, TENSE_BY_ID } from '../lib/conjugate.js';
import { loadVerbs, COMMON_VERBS } from '../lib/verbs-data.js';
import { speak, supported as speechSupported, hasFrenchVoice } from '../lib/speech.js';
import { POS_LABELS } from './wordform.js';

const isFrench = (w) => !w.lang || w.lang === 'fr';
const genderOf = (w) => w.gender || impliedGender(w.source);
const bareNoun = (s) => s.replace(/^(?:(?:le|la|les|un|une)\s+|l['’])/i, '');

const DEFAULT_TENSES = ['present', 'passeCompose', 'imparfait', 'futur'];
const DRILL_TENSES = TENSES.filter((t) => t.id !== 'subjonctifImparfait');

const settings = { mode: 'meaning', source: 'all', length: 20, tenses: [...DEFAULT_TENSES], verbSource: 'mine' };

function clozeRange(w, verbData) {
  if (!w.example) return null;
  const forms = new Set([w.source, bareNoun(w.source)]);
  const bare = bareNoun(w.source);
  for (const suffix of ['s', 'x', 'e', 'es']) forms.add(bare + suffix);
  if (verbData && (w.pos === 'verb' || /(er|ir|re)$/.test(w.source))) {
    const r = conjugate(w.source, { groups: verbData.groups });
    if (r) for (const f of allForms(r).keys()) forms.add(f);
  }
  return findInSentence(w.example, [...forms]);
}

const MODES = [
  { id: 'meaning', title: 'Choose the meaning', desc: 'See a French word and pick its English meaning.', min: 4, eligible: (w) => !!w.target },
  { id: 'recall', title: 'Type the French', desc: 'See the English and write the French, accents included.', min: 1, eligible: (w) => !!w.target && isFrench(w) },
  { id: 'listen', title: 'Dictation', desc: 'Hear a word and spell it.', min: 1, eligible: (w) => isFrench(w), speech: true },
  { id: 'gender', title: 'Masculine or feminine', desc: 'Decide between un and une for your nouns.', min: 1, eligible: (w) => isFrench(w) && !!genderOf(w) },
  { id: 'cloze', title: 'Fill the gap', desc: 'Complete your own example sentences.', min: 1, eligible: (w, vd) => isFrench(w) && !!clozeRange(w, vd) },
  { id: 'conjugation', title: 'Conjugation', desc: 'Write the right form for a person and a tense.', min: 0, eligible: () => false }
];

function sourceList() {
  return [
    ['all', 'All words'], ['soon', 'Due in the next 3 days'], ['struggling', 'Often forgotten'],
    ['recent', 'Added in the last 7 days'], ['known', 'Known words'],
    ...words.allTags().map(([t]) => [`tag:${t}`, `Tag: ${t}`])
  ];
}

function pool(source) {
  const now = Date.now();
  const all = words.all();
  if (source === 'soon') return all.filter((w) => w.card.state !== 'new' && (isDue(w.card, now) || w.card.due < now + 3 * DAY));
  if (source === 'struggling') return all.filter((w) => w.card.lapses >= 2 || (w.card.state !== 'new' && w.card.ease < 2.1));
  if (source === 'recent') return all.filter((w) => w.created > now - 7 * DAY);
  if (source === 'known') return all.filter((w) => statusOf(w.card) === 'known');
  if (source.startsWith('tag:')) return all.filter((w) => w.tags.includes(source.slice(4)));
  return all;
}

function myVerbs(verbData) {
  return words.all().filter((w) => isFrench(w) && (w.pos === 'verb' || (!w.pos && /(er|ir|re)$/.test(w.source))) && conjugate(w.source, { groups: verbData.groups })).map((w) => w.source);
}

// ---------- Question builders ----------

function meaningQuestion(w, list) {
  const others = shuffle(list.filter((x) => x.id !== w.id && x.target && fold(x.target) !== fold(w.target)));
  const samePos = others.filter((x) => x.pos && x.pos === w.pos);
  const picks = [];
  for (const x of [...samePos, ...others]) {
    if (picks.length === 3) break;
    if (!picks.some((p) => fold(p.target) === fold(x.target))) picks.push(x);
  }
  const choices = shuffle([w, ...picks]);
  return {
    kind: 'choice', word: w, prompt: displayWord(w), lang: w.lang || 'fr', sub: w.pos ? POS_LABELS[w.pos].toLowerCase() : '',
    choices: choices.map((c) => c.target), correct: choices.indexOf(w), answer: w.target, say: w.source, review: `${displayWord(w)}: ${w.target}`
  };
}

function genderQuestion(w) {
  const g = genderOf(w);
  const noun = bareNoun(w.source);
  return {
    kind: 'choice', word: w, prompt: noun, lang: 'fr', sub: w.target || '',
    choices: ['un (masculine)', 'une (feminine)'], correct: g === 'm' ? 0 : 1,
    answer: `${article(noun, g, { definite: false })}${noun}, ${article(noun, g)}${noun}`, say: `${article(noun, g, { definite: false })}${noun}`,
    review: `${article(noun, g, { definite: false })}${noun}`
  };
}

function recallQuestion(w) {
  return {
    kind: 'type', word: w, prompt: w.target, lang: 'en', sub: `in French${w.pos ? `, ${POS_LABELS[w.pos].toLowerCase()}` : ''}`,
    expected: w.source, answerLang: 'fr', answer: displayWord(w), say: w.source, review: `${w.target}: ${displayWord(w)}`
  };
}

function listenQuestion(w) {
  return {
    kind: 'type', word: w, audio: w.source, sub: 'Type what you hear', expected: w.source, answerLang: 'fr',
    answer: `${displayWord(w)}${w.target ? `, ${w.target}` : ''}`, say: w.source, review: displayWord(w)
  };
}

function clozeQuestion(w, verbData) {
  const [a, b] = clozeRange(w, verbData);
  const gap = w.example.slice(a, b);
  return {
    kind: 'type', word: w, cloze: [w.example.slice(0, a), w.example.slice(b)], sub: w.target ? `Hint: ${w.target}` : '',
    expected: gap, answerLang: 'fr', answer: w.example, say: w.example, review: `${w.example}`, noTypos: true
  };
}

function variants(text) {
  // "sommes allé(e)s" -> sommes allés / sommes allées / sommes allé(e)s
  const out = new Set([text]);
  const swap = (s, from, tos) => tos.map((t) => s.split(from).join(t));
  let list = [text];
  for (const [from, tos] of [['(e)s', ['s', 'es']], ['(es)', ['', 'es']], ['(e)', ['', 'e']]]) {
    list = list.flatMap((s) => (s.includes(from) ? swap(s, from, tos) : [s]));
  }
  list.forEach((s) => out.add(s));
  return [...out];
}

function conjugationQuestions(verbs, tenses, n, verbData) {
  const out = [];
  let guard = 0;
  while (out.length < n && guard++ < n * 20) {
    const verb = verbs[Math.floor(Math.random() * verbs.length)];
    const r = conjugate(verb, { groups: verbData.groups });
    if (!r) continue;
    const tenseId = tenses[Math.floor(Math.random() * tenses.length)];
    const parts = pronounParts(r, tenseId);
    const options = parts.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
    if (!options.length) continue;
    const i = options[Math.floor(Math.random() * options.length)];
    const [pro, verbPart] = parts[i];
    if (out.some((q) => q.key === `${verb}|${tenseId}|${i}`)) continue;
    const tense = TENSE_BY_ID[tenseId];
    const full = pro ? (pro.endsWith("'") ? pro + verbPart : `${pro} ${verbPart}`) : verbPart;
    out.push({
      key: `${verb}|${tenseId}|${i}`, kind: 'type', prompt: r.display, lang: 'fr',
      sub: `${tense.mood === 'Indicatif' ? '' : `${tense.mood.toLowerCase()} `}${tense.label.toLowerCase()}`,
      pronoun: tenseId === 'imperatif' ? `(${['', 'tu', '', 'nous', 'vous'][[1, 3, 4][i]] || ''})`.replace('()', '') : pro,
      expected: variants(verbPart).join(', '), answerLang: 'fr', answer: full, say: full, review: `${r.display}, ${tense.label.toLowerCase()}: ${full}`,
      noTypos: true, subject: pro
    });
  }
  return out;
}

// ---------- Screen ----------

export function render(root, params, ctx) {
  const page = h('div', { class: 'page' });
  mount(root, page);
  let verbData = null;
  let cleanupKeys = null;

  const setKeys = (fn) => {
    if (cleanupKeys) document.removeEventListener('keydown', cleanupKeys);
    cleanupKeys = fn;
    if (fn) document.addEventListener('keydown', fn);
  };

  function setup() {
    setKeys(null);
    const all = words.all();
    const src = pool(settings.source);
    const counts = Object.fromEntries(MODES.map((m) => [m.id, src.filter((w) => m.eligible(w, verbData)).length]));
    const mineVerbs = verbData ? myVerbs(verbData) : [];

    const modeButtons = h('div', { class: 'modes', role: 'radiogroup', 'aria-label': 'Drill' },
      MODES.map((m) => {
        let avail;
        if (m.id === 'conjugation') avail = `${plural(mineVerbs.length, 'verb')} in your list, plus common verbs`;
        else if (m.speech && !speechSupported) avail = 'This browser cannot read text aloud';
        else if (m.speech && !hasFrenchVoice()) avail = 'Needs a French voice: add one in your system language settings';
        else avail = counts[m.id] >= m.min ? plural(counts[m.id], 'word') : (m.min > 1 ? `Needs ${m.min} words with translations` : 'No words yet');
        return h('button', { type: 'button', class: 'mode', role: 'radio', 'aria-checked': String(settings.mode === m.id), 'aria-pressed': String(settings.mode === m.id), onClick: () => { settings.mode = m.id; setup(); } },
          h('h3', null, m.title), h('p', null, m.desc), h('span', { class: 'avail' }, avail));
      }));

    const lengthSeg = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Length' },
      [10, 20, 40].map((n) => h('button', { type: 'button', 'aria-pressed': String(settings.length === n), onClick: () => { settings.length = n; setup(); } }, `${n}`)));

    let options;
    if (settings.mode === 'conjugation') {
      const tenseChips = h('div', { class: 'cluster' }, DRILL_TENSES.map((t) => h('button', {
        type: 'button', class: 'tag', 'aria-pressed': String(settings.tenses.includes(t.id)),
        onClick: () => {
          settings.tenses = settings.tenses.includes(t.id) ? settings.tenses.filter((x) => x !== t.id) : [...settings.tenses, t.id];
          if (!settings.tenses.length) settings.tenses = ['present'];
          setup();
        }
      }, `${t.mood === 'Indicatif' ? '' : `${t.mood} `}${t.label.toLowerCase()}`)));
      const verbSeg = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Verbs' },
        [['mine', 'My verbs'], ['common', 'Common verbs'], ['both', 'Both']].map(([v, label]) =>
          h('button', { type: 'button', 'aria-pressed': String(settings.verbSource === v), onClick: () => { settings.verbSource = v; setup(); } }, label)));
      options = h('div', { class: 'stack' },
        h('div', null, h('span', { class: 'label' }, 'Tenses'), tenseChips),
        h('div', null, h('span', { class: 'label' }, 'Verbs'), verbSeg,
          settings.verbSource === 'mine' && !mineVerbs.length ? h('div', { class: 'small muted', style: { marginTop: '6px' } }, 'You have no verbs saved yet, so common verbs will be used.') : null));
    } else {
      const sourceSel = h('select', { class: 'input', 'aria-label': 'Words to practise', style: { width: 'auto' } },
        sourceList().map(([v, l]) => h('option', { value: v, selected: v === settings.source }, l)));
      sourceSel.addEventListener('change', () => { settings.source = sourceSel.value; setup(); });
      options = h('div', null, h('span', { class: 'label' }, 'Words'), sourceSel);
    }

    const strict = h('input', { type: 'checkbox', checked: store.get().settings.practice.strictAccents });
    strict.addEventListener('change', () => store.update((s) => { s.settings.practice.strictAccents = strict.checked; }, 'settings'));

    mount(page,
      h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Practice'),
        h('p', null, 'Short drills on your own words. Practice does not change when cards are due for review.'))),
      !all.length && settings.mode !== 'conjugation'
        ? h('div', { class: 'notice' }, h('p', null, 'Add some words first. Conjugation practice works without any.'))
        : null,
      modeButtons,
      h('div', { class: 'stack', style: { marginTop: '24px', gap: '18px' } },
        options,
        h('div', null, h('span', { class: 'label' }, 'Questions'), lengthSeg),
        h('label', { class: 'check small' }, strict, 'Accents must be exact when typing'),
        h('div', null, button('Start', { kind: 'primary', size: 'lg', icon: 'play', onClick: () => start() }))));
  }

  function buildQuestions() {
    const n = settings.length;
    const mode = settings.mode;
    if (mode === 'conjugation') {
      let verbs = [];
      if (params.verb) verbs = [params.verb];
      else {
        const mine = myVerbs(verbData);
        if (settings.verbSource !== 'common') verbs.push(...mine);
        if (settings.verbSource !== 'mine' || !mine.length) verbs.push(...COMMON_VERBS.slice(0, 40));
      }
      return conjugationQuestions([...new Set(verbs)], settings.tenses, n, verbData);
    }
    const m = MODES.find((x) => x.id === mode);
    if (m.speech && !(speechSupported && hasFrenchVoice())) return [];
    const src = pool(settings.source).filter((w) => m.eligible(w, verbData));
    if (src.length < m.min) return [];
    const picked = shuffle(src).slice(0, n);
    const everyone = words.all().filter((w) => w.target);
    return picked.map((w) => {
      if (mode === 'meaning') return meaningQuestion(w, everyone.length >= 4 ? everyone : src);
      if (mode === 'gender') return genderQuestion(w);
      if (mode === 'recall') return recallQuestion(w);
      if (mode === 'listen') return listenQuestion(w);
      return clozeQuestion(w, verbData);
    });
  }

  function start(questions = null) {
    const qs = questions || buildQuestions();
    if (!qs.length) { toast('Not enough words for this drill. Try another drill or word list.', { kind: 'error' }); return; }
    run(qs);
  }

  function run(questions) {
    let i = 0;
    let right = 0;
    const misses = [];
    const strictAccents = store.get().settings.practice.strictAccents;

    const record = () => store.update((s) => { touchDay(s, dayKey()).p += 1; }, 'progress');

    function show() {
      if (i >= questions.length) { results(); return; }
      const q = questions[i];
      let answered = false;
      let focusAfter = null;
      const feedback = h('div', { class: 'feedback', 'aria-live': 'polite' });
      const nextBtn = button('Continue', { kind: 'primary', size: 'lg', onClick: () => { i++; show(); } });
      nextBtn.hidden = true;

      const finish = (ok, note) => {
        answered = true;
        record();
        if (ok) right++; else misses.push(q);
        feedback.className = `feedback ${ok ? 'ok' : 'bad'}`;
        mount(feedback, ok ? (note || 'Right.') : h('span', null, note ? `${note} ` : 'Not quite. ', 'Answer: ', h('strong', { lang: q.answerLang || 'fr' }, q.answer)));
        if (ok && q.answer && q.kind === 'type' && note) feedback.append(' ', h('strong', { lang: 'fr' }, q.answer));
        nextBtn.hidden = false;
        setTimeout(() => nextBtn.focus(), 10);
        if (q.say && (q.kind === 'choice' || !ok)) speak(q.say);
      };

      const card = h('div', { class: 'cardface' });
      if (q.audio) {
        card.append(button('Play again', { kind: 'primary', icon: 'sound', onClick: () => speak(q.audio) }),
          h('button', { class: 'link-btn small', type: 'button', onClick: () => speak(q.audio, { rate: 0.6 }) }, 'Slower'));
        setTimeout(() => speak(q.audio), 150);
      } else if (q.cloze) {
        card.append(h('div', { class: 'cloze', lang: 'fr' }, q.cloze[0], h('span', { class: 'gap' }, '   '), q.cloze[1]));
      } else {
        card.append(h('div', { class: `prompt${q.lang === 'en' ? ' en' : ''}`, lang: q.lang }, q.prompt));
      }
      if (q.sub) card.append(h('div', { class: 'sub' }, q.sub));

      let body;
      if (q.kind === 'choice') {
        body = h('div', { class: 'choices' }, q.choices.map((c, k) => h('button', {
          class: 'choice', type: 'button', onClick: (e) => choose(k, e.currentTarget)
        }, h('kbd', null, String(k + 1)), h('span', null, c))));
        function choose(k) {
          if (answered) return;
          const btns = [...body.children];
          btns.forEach((b) => { b.disabled = true; });
          btns[q.correct].classList.add('right');
          if (k !== q.correct) btns[k].classList.add('wrong');
          finish(k === q.correct);
        }
        setKeys((e) => {
          if (document.querySelector('dialog[open]')) return;
          if (!answered && /^[1-4]$/.test(e.key) && Number(e.key) <= q.choices.length) { e.preventDefault(); choose(Number(e.key) - 1); }
          else if (answered && e.key === 'Enter' && document.activeElement !== nextBtn) { e.preventDefault(); nextBtn.click(); }
          else if (e.key === 's' && q.say) speak(q.say);
        });
      } else {
        const input = h('input', { class: 'input input-lg input-fr', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', lang: 'fr', 'aria-label': 'Your answer' });
        const check = () => {
          if (answered) { nextBtn.click(); return; }
          let value = input.value.trim();
          if (!value) { input.focus(); return; }
          if (q.subject) {
            // Accept answers typed with their subject: "nous finissions".
            const subj = fold(q.subject);
            const v = fold(value);
            if (v.startsWith(`${subj} `)) value = value.slice(q.subject.length).trim();
            else if (subj.endsWith("'") && v.startsWith(subj)) value = value.slice(q.subject.length).trim();
          }
          const r = checkAnswer(value, q.expected, { lang: q.answerLang, strictAccents, allowTypos: !q.noTypos });
          input.disabled = true;
          if (r.ok && r.exact) finish(true);
          else if (r.ok && r.accents) finish(true, 'Right, but check the accents:');
          else if (r.ok && r.typo) finish(true, 'Almost. Spelling:');
          else finish(false, r.accents ? 'Check the accents.' : '');
        };
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); check(); } });
        const row = h('div', { class: 'input-group', style: { width: '100%', maxWidth: '460px' } },
          q.pronoun ? h('span', { class: 'serif', style: { alignSelf: 'center', fontSize: '1.2rem', color: 'var(--muted)' } }, q.pronoun) : null,
          input,
          button('Check', { kind: 'primary', onClick: check }));
        body = h('div', { class: 'field', style: { width: '100%', alignItems: 'center' } }, row, Object.assign(accentBar(input), { className: 'accents always' }));
        focusAfter = input;
        setKeys((e) => {
          if (answered && e.key === 'Enter' && e.target === document.body) { e.preventDefault(); nextBtn.click(); }
        });
      }

      mount(page,
        h('div', { class: 'session' },
          h('div', { class: 'session-top' },
            button('Stop', { kind: 'ghost', size: 'sm', icon: 'back', onClick: () => (i ? results() : setup()) }),
            h('span', { class: 'small muted num' }, `${i + 1} of ${questions.length}`),
            h('span', { class: 'small num', title: 'Right so far' }, `${right} right`)),
          card,
          h('div', { class: 'stack', style: { alignItems: 'center', marginTop: '16px' } }, body, feedback, nextBtn)));
      focusAfter?.focus();
    }

    function results() {
      setKeys(null);
      const total = right + misses.length;
      mount(page, h('div', { class: 'session' },
        h('div', { class: 'done-block stack', style: { alignItems: 'center' } },
          h('div', { class: 'big' }, `${right} of ${total}`),
          h('p', { class: 'muted' }, total ? (misses.length ? `${plural(misses.length, 'mistake')} to look at.` : 'No mistakes.') : 'No answers.'),
          misses.length ? h('div', { class: 'misses' }, h('ul', null, misses.map((q) => h('li', null,
            h('span', { lang: 'fr', class: 'fr' }, q.review),
            q.say ? h('button', { class: 'btn btn-ghost btn-sm btn-icon', type: 'button', title: 'Play', onClick: () => speak(q.say) }, icon('sound')) : null)))) : null,
          h('div', { class: 'cluster', style: { justifyContent: 'center', marginTop: '10px' } },
            misses.length ? button('Practise the mistakes', { kind: 'primary', onClick: () => run(shuffle(misses)) }) : null,
            button('New round', { onClick: () => start() }),
            button('Choose another drill', { kind: 'ghost', onClick: () => { params = {}; history.replaceState(null, '', '#/practice'); setup(); } })))));
    }

    show();
  }

  // Voices load after the page; redraw the drill list when they arrive.
  if (speechSupported) window.speechSynthesis.addEventListener?.('voiceschanged', () => { if (page.querySelector('.modes')) setup(); }, { once: true });

  loadVerbs().then((d) => {
    verbData = d;
    if (params.mode && MODES.some((m) => m.id === params.mode)) settings.mode = params.mode;
    if (params.mode === 'conjugation' && params.verb) start();
    else setup();
  });
  mount(page, h('p', { class: 'muted' }, 'Loading…'));

  return () => setKeys(null);
}
