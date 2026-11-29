// Verbs: conjugation tables for any French verb, offline.

import * as words from '../lib/words.js';
import { h, icon, mount, button } from '../lib/dom.js';
import { toast } from '../lib/ui.js';
import { conjugate, pronounParts, TENSES } from '../lib/conjugate.js';
import { loadVerbs, suggest, COMMON_VERBS } from '../lib/verbs-data.js';
import { describe, byInfinitive } from '../lib/lemma.js';
import { levenshtein, fold } from '../lib/french.js';
import { speak } from '../lib/speech.js';

const TYPE_LABEL = {
  er: 'Regular -er verb (first group)',
  ir: 'Regular -ir verb, like finir (second group)',
  re: 'Regular -re verb, like vendre',
  irregular: 'Irregular verb'
};

let lastQuery = '';
let showLiterary = false;

function closest(data, word, n = 4) {
  const f = fold(word);
  const scored = [];
  for (const [fv, verb] of data.folded) {
    if (Math.abs(fv.length - f.length) > 2) continue;
    const d = levenshtein(fv, f);
    if (d <= 2) scored.push([d, verb]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
}

function tenseBlock(result, tense) {
  const parts = pronounParts(result, tense.id);
  if (!parts.length || parts.every((p) => !p)) return null;
  return h('div', { class: 'tense' },
    h('h3', null, tense.label, tense.literary ? h('span', { class: 'muted small' }, ' (literary)') : null),
    h('ol', { lang: 'fr' }, parts.filter(Boolean).map(([pro, verb]) => h('li', null,
      pro ? h('span', { class: 'pro' }, pro.endsWith("'") ? pro : `${pro} `) : null, verb))));
}

function table(result) {
  const moods = ['Indicatif', 'Conditionnel', 'Subjonctif', 'Impératif'];
  return moods.map((mood) => {
    const blocks = TENSES.filter((t) => t.mood === mood && (showLiterary || !t.literary)).map((t) => tenseBlock(result, t)).filter(Boolean);
    if (!blocks.length) return null;
    return h('section', { class: 'mood' }, h('h2', null, mood), h('div', { class: 'tenses' }, blocks));
  });
}

export function render(root, params, ctx) {
  const input = h('input', {
    class: 'input input-lg input-fr', type: 'search', lang: 'fr', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off',
    placeholder: 'Type a verb: prendre, se lever, vont', 'aria-label': 'Verb', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false'
  });
  const list = h('ul', { class: 'suggest-list', role: 'listbox', hidden: true });
  const out = h('div');
  let data = null;
  let active = -1;

  const page = h('div', { class: 'page' },
    h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Verbs'),
      h('p', null, 'Every tense of about 7,000 French verbs, offline. Type a conjugated form to find its infinitive.'))),
    h('form', { class: 'suggest', onSubmit: (e) => { e.preventDefault(); go(active >= 0 ? list.children[active]?.dataset.verb : input.value); } },
      h('div', { class: 'input-group' }, input, button('Show', { type: 'submit', kind: 'primary', icon: 'search' })),
      list),
    out);
  mount(root, page);

  const closeList = () => { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); };
  const fillList = () => {
    if (!data) return;
    const items = suggest(data, input.value);
    if (!items.length || (items.length === 1 && items[0] === input.value.trim())) { closeList(); return; }
    mount(list, items.map((v, i) => h('li', { role: 'option', id: `sg-${i}`, dataset: { verb: v }, 'aria-selected': 'false', onMousedown: (e) => { e.preventDefault(); go(v); } }, v)));
    list.hidden = false;
    active = -1;
    input.setAttribute('aria-expanded', 'true');
  };
  const move = (d) => {
    if (list.hidden) return;
    const n = list.children.length;
    active = (active + d + n) % n;
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    input.setAttribute('aria-activedescendant', `sg-${active}`);
  };
  input.addEventListener('input', fillList);
  input.addEventListener('blur', () => setTimeout(closeList, 100));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Escape') closeList();
  });

  function startPanel() {
    mount(out, h('div', { class: 'section', style: { marginTop: '28px' } },
      h('h2', null, 'Common verbs'),
      h('div', { class: 'cluster', style: { marginTop: '12px' } }, COMMON_VERBS.slice(0, 32).map((v) => h('button', { class: 'tag', type: 'button', onClick: () => go(v), lang: 'fr' }, v)))));
  }

  function notFound(query) {
    const readings = data.lemmatizer.lookup(query);
    const groupsOf = byInfinitive(readings);
    if (groupsOf.length) {
      // A conjugated form: explain it and show the first infinitive.
      const first = groupsOf[0].infinitive;
      show(first, h('div', { class: 'notice', style: { marginTop: '20px' } },
        h('p', null, h('strong', { class: 'fr' }, query), ' is ',
          groupsOf.map((g, i) => [i ? ' or ' : '', 'a form of ', h('button', { class: 'link-btn fr', type: 'button', onClick: () => go(g.infinitive) }, g.infinitive), ` (${g.readings.slice(0, 3).map(describe).join('; ')})`]), '.')));
      return;
    }
    const near = closest(data, query);
    mount(out, h('div', { class: 'empty' },
      h('h2', null, `No conjugation found for "${query}"`),
      h('p', null, 'It is not in the offline tables. Check the spelling, or ask the tutor for rare and defective verbs.'),
      near.length ? h('p', null, 'Did you mean ', near.map((v, i) => [i ? ', ' : '', h('button', { class: 'link-btn fr', type: 'button', onClick: () => go(v) }, v)]), '?') : null,
      ctx.has('tutor') ? h('a', { class: 'btn', href: `#/tutor?ask=${encodeURIComponent(`Conjugate the French verb "${query}" in the present, passé composé, imparfait and future, and point out anything irregular.`)}` }, icon('tutor'), 'Ask the tutor') : null));
  }

  function show(verb, preface = null) {
    const r = conjugate(verb, { groups: data.groups });
    if (!r) { notFound(verb); return; }
    const saved = words.findByText(r.display);
    const head = h('div', { class: 'verb-head' },
      h('div', null,
        h('div', { class: 'inf', lang: 'fr' }, r.display),
        h('div', { class: 'small muted', style: { marginTop: '8px' } },
          `${TYPE_LABEL[r.type]}. Auxiliary ${r.auxiliary}. Participles: `,
          h('span', { class: 'fr' }, [r.participles.present, r.participles.past].filter(Boolean).join(', ')), '.')),
      h('div', { class: 'cluster' },
        button('Listen', { icon: 'sound', onClick: () => speak(r.display) }),
        saved
          ? button('In your words', { icon: 'check', onClick: async () => { const { openWordForm } = await import('./wordform.js'); openWordForm(saved); } })
          : button('Add to words', { icon: 'plus', onClick: () => {
              const { word } = words.add({ source: r.display, pos: 'verb', origin: 'manual' });
              toast(`Added ${word.source}. Add its translation when you have it.`, { action: { label: 'Edit', onClick: async () => { const { openWordForm } = await import('./wordform.js'); openWordForm(words.find(word.id)); } } });
              show(verb, preface);
            } }),
        ctx.has('practice') ? h('a', { class: 'btn btn-primary', href: `#/practice?mode=conjugation&verb=${encodeURIComponent(r.display)}` }, icon('practice'), 'Practise') : null));

    const notes = [...r.notes];
    if (r.bothAux) notes.push(`With a direct object it takes avoir: j'ai ${r.participles.past} la valise.`);
    if (r.pronominal) notes.push('Pronominal verbs always use être in compound tenses; the participle agrees with the subject.');

    mount(out,
      preface,
      head,
      notes.length ? h('ul', { class: 'small', style: { margin: '14px 0 0', paddingLeft: '18px', color: 'var(--ink-2)' } }, notes.map((n) => h('li', null, n))) : null,
      h('label', { class: 'check small', style: { marginTop: '18px' } },
        h('input', { type: 'checkbox', checked: showLiterary, onChange: (e) => { showLiterary = e.target.checked; show(verb, preface); } }),
        'Show literary tenses (passé simple, imperfect subjunctive)'),
      table(r));
  }

  function go(value) {
    closeList();
    const q = String(value ?? '').trim();
    if (!q) return;
    input.value = q;
    lastQuery = q;
    history.replaceState(null, '', `#/verbs?v=${encodeURIComponent(q)}`);
    show(q);
  }

  loadVerbs().then((d) => {
    data = d;
    const initial = params.v || lastQuery;
    if (initial) go(initial); else startPanel();
    if (!initial) input.focus();
  });
  mount(out, h('p', { class: 'muted' }, 'Loading verbs…'));
}
