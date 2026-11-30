// Words: the collection with search, filters, bulk edits, import and export.

import * as store from '../lib/store.js';
import * as words from '../lib/words.js';
import { h, icon, mount, button, select, field } from '../lib/dom.js';
import { openDialog, openMenu, toast, confirmDialog } from '../lib/ui.js';
import { fold, displayWord, lookupKey } from '../lib/french.js';
import { statusOf, isDue, dueCounts } from '../lib/srs.js';
import { formatDue, debounce, plural, download, dayKey, pickFile } from '../lib/util.js';
import { parseWordList, toCsv } from '../lib/importers.js';
import { introducedToday } from '../lib/stats.js';
import { openWordForm, deleteWithUndo } from './wordform.js';
import { loadStarter, STARTER_SIZE, STARTER_TAG } from '../lib/starter.js';

const PAGE = 200;
const view = { q: '', status: 'all', tag: '', sort: 'newest', limit: PAGE, selected: new Set() };

const STATUS_FILTERS = [
  ['all', 'All words'], ['due', 'Due now'], ['new', 'New'], ['learning', 'Learning'],
  ['review', 'Reviewing'], ['known', 'Known'], ['struggling', 'Often forgotten'], ['untranslated', 'No translation']
];
const SORTS = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['az', 'French A to Z'], ['target-az', 'English A to Z'], ['due', 'Next review'], ['lapses', 'Most forgotten']];
const LABEL = { new: 'New', learning: 'Learning', review: 'Reviewing', known: 'Known' };

function matches(w, q, now) {
  if (q) {
    const hay = fold(`${w.source} ${w.target} ${w.notes} ${w.example} ${w.tags.join(' ')}`);
    if (!q.split(' ').every((part) => hay.includes(part))) return false;
  }
  if (view.tag && !w.tags.includes(view.tag)) return false;
  const st = statusOf(w.card);
  switch (view.status) {
    case 'due': return isDue(w.card, now, 20 * 60_000);
    case 'struggling': return w.card.lapses >= 2 || (w.card.state !== 'new' && w.card.ease < 2.0);
    case 'untranslated': return !w.target;
    case 'all': return true;
    default: return st === view.status;
  }
}

function sorted(list) {
  const out = list.slice();
  const byKey = (a, b) => lookupKey(a.source).localeCompare(lookupKey(b.source), 'fr');
  const byTranslation = (a, b) => {
    const aTarget = fold(a.target);
    const bTarget = fold(b.target);
    return Number(!aTarget) - Number(!bTarget)
      || aTarget.localeCompare(bTarget, 'en')
      || byKey(a, b);
  };
  switch (view.sort) {
    case 'oldest': return out.sort((a, b) => a.created - b.created);
    case 'az': return out.sort(byKey);
    case 'target-az': return out.sort(byTranslation);
    case 'due': return out.sort((a, b) => (a.card.state === 'new') - (b.card.state === 'new') || a.card.due - b.card.due);
    case 'lapses': return out.sort((a, b) => b.card.lapses - a.card.lapses || byKey(a, b));
    default: return out.sort((a, b) => b.created - a.created);
  }
}

function filtered() {
  const now = Date.now();
  const q = fold(view.q);
  return sorted(words.all().filter((w) => matches(w, q, now)));
}

function dueText(w, now) {
  if (w.card.state === 'new') return '';
  return formatDue(w.card.due, now);
}

function row(w, now, onToggle) {
  const st = statusOf(w.card);
  const checked = view.selected.has(w.id);
  const box = h('input', { type: 'checkbox', checked, 'aria-label': `Select ${w.source}` });
  box.addEventListener('click', (e) => e.stopPropagation());
  box.addEventListener('change', () => onToggle(w.id, box.checked));
  const el = h('div', {
    class: `wrow${checked ? ' selected' : ''}`,
    tabindex: '0',
    dataset: { id: w.id },
    onClick: () => openWordForm(words.find(w.id)),
    onKeydown: (e) => { if (e.key === 'Enter') openWordForm(words.find(w.id)); }
  },
    box,
    h('div', { class: 'w', lang: w.lang || 'fr' }, displayWord(w)),
    h('div', { class: 't' }, w.target || h('span', { class: 'muted small' }, 'no translation')),
    h('div', { class: 'st' }, h('span', { class: `status status-${st}` }, LABEL[st])),
    h('div', { class: 'due' }, dueText(w, now)),
    w.tags.length ? h('div', { class: 'tags' }, w.tags.map((t) => h('span', { class: 'tag' }, t))) : null);
  return el;
}

// ---------- Import ----------

export function openImport({ text = '' } = {}) {
  const area = h('textarea', { class: 'input input-fr', rows: '9', spellcheck: 'false', placeholder: 'maison = house\nmanger = to eat\nla voiture = car' }, text);
  const tag = h('input', { class: 'input', placeholder: 'For example: chapter 3', maxlength: '40' });
  const preview = h('div', { class: 'small', 'aria-live': 'polite' });
  let parsed = { words: [], format: 'empty' };
  let fresh = [];

  const update = () => {
    parsed = parseWordList(area.value);
    const known = new Set(words.index().keys());
    const seen = new Set();
    fresh = parsed.words.filter((w) => {
      const k = lookupKey(w.source);
      if (!k || known.has(k) || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const skipped = parsed.words.length - fresh.length;
    const sample = fresh.slice(0, 6);
    preview.replaceChildren(
      parsed.words.length
        ? h('p', null, `${plural(fresh.length, 'new word')} found${skipped ? `, ${skipped} already in your list` : ''}.`)
        : h('p', { class: 'muted' }, 'Nothing to import yet.'),
      sample.length ? h('ul', { class: 'pick-list' }, sample.map((w) => h('li', null, h('label', null,
        h('span', { class: 'w' }, displayWord(w)), h('span', { class: 'muted' }, w.target))))) : null,
      fresh.length > sample.length ? h('p', { class: 'muted' }, `and ${fresh.length - sample.length} more`) : null);
    const btn = document.getElementById('import-go');
    if (btn) { btn.disabled = !fresh.length; btn.querySelector('span').textContent = fresh.length ? `Import ${plural(fresh.length, 'word')}` : 'Import'; }
  };
  area.addEventListener('input', debounce(update, 200));

  const chooseFile = button('Choose a file', { icon: 'upload', onClick: async () => {
    const file = await pickFile('.txt,.csv,.tsv,.json,text/plain,text/csv,application/json');
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast('That file is larger than 20 MB.', { kind: 'error' }); return; }
    area.value = await file.text();
    update();
  } });

  openDialog({
    title: 'Import words',
    wide: true,
    body: h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, 'Paste one word per line, with = between the French and the English. CSV or TSV files with a header row, Anki text exports and Frenmot JSON exports work too. Words already in your list are skipped.'),
      area,
      h('div', null, chooseFile),
      field('Tag the imported words (optional)', tag),
      preview),
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      { label: 'Import', kind: 'primary', id: 'import-go', onClick: () => {
        if (!fresh.length) return false;
        const { added } = words.addMany(fresh, { origin: 'import', tag: tag.value.trim() || undefined, keepProgress: parsed.format === 'json' });
        toast(`Imported ${plural(added, 'word')}.`);
        return true;
      } }
    ]
  });
  update();
  setTimeout(() => area.focus(), 30);
}

function exportMenu(anchor) {
  openMenu(anchor, [
    { label: 'CSV for spreadsheets and Anki', icon: 'download', onClick: () => {
      download(`frenmot-words-${dayKey()}.csv`, toCsv(words.all()), 'text/csv;charset=utf-8');
    } },
    { label: 'JSON with review progress', icon: 'download', onClick: () => {
      download(`frenmot-words-${dayKey()}.json`, JSON.stringify(words.all(), null, 1));
    } }
  ]);
}

// ---------- Starter deck ----------

export async function offerStarter(ctx) {
  const s = store.get();
  const ok = await confirmDialog({
    title: `Add the ${STARTER_SIZE} most common French words?`,
    message: `They are added as new cards and reach you at your daily limit of ${s.settings.review.newPerDay} new cards, most frequent first. Words you already have are skipped, and the set is tagged "${STARTER_TAG}" so you can find or remove it later.`,
    confirm: 'Add words'
  });
  if (!ok) return;
  try {
    const rows = await loadStarter();
    const { added } = words.addMany(rows, { origin: 'starter', tag: STARTER_TAG });
    store.update((st) => { st.meta.starterAdded = true; }, 'meta');
    toast(`Added ${plural(added, 'word')}.`, ctx?.has('review') ? { action: { label: 'Start review', onClick: () => ctx.navigate('review') } } : {});
  } catch (err) {
    toast(err.message, { kind: 'error' });
  }
}

// ---------- Bulk actions ----------

function askTag(title, options) {
  return new Promise((resolve) => {
    const list = h('datalist', { id: 'bulk-tags' }, (options || words.allTags().map(([t]) => t)).map((t) => h('option', { value: t })));
    const input = options
      ? select(options.map((t) => [t, t]), options[0])
      : h('input', { class: 'input', list: 'bulk-tags', maxlength: '40', autocomplete: 'off' });
    let done = false;
    openDialog({
      title,
      body: h('div', null, field('Tag', input), list),
      actions: [
        { label: 'Cancel', kind: 'ghost' },
        { label: 'Apply', kind: 'primary', onClick: () => { done = true; resolve(input.value.trim() || null); } }
      ],
      onClose: () => { if (!done) resolve(null); }
    });
    setTimeout(() => input.focus(), 30);
  });
}

// ---------- Screen ----------

export function render(root, params, ctx) {
  if (params.q != null) { view.q = params.q; view.limit = PAGE; }
  view.selected.clear();

  const search = h('input', { class: 'input', type: 'search', value: view.q, placeholder: 'Search words, translations, notes, tags', 'aria-label': 'Search words' });
  const statusSel = select(STATUS_FILTERS, view.status, { 'aria-label': 'Filter by status' });
  const tagSel = h('select', { class: 'input', 'aria-label': 'Filter by tag' });
  const sortSel = select(SORTS, view.sort, { 'aria-label': 'Sort' });
  const summary = h('p');
  const list = h('div', { class: 'wlist', role: 'list' });
  const more = h('div', { class: 'more-row' });
  const bulk = h('div', { class: 'bulkbar', hidden: true });
  const allBox = h('input', { type: 'checkbox', 'aria-label': 'Select all shown words' });

  const fillTags = () => {
    const tags = words.allTags();
    if (view.tag && !tags.some(([t]) => t === view.tag)) view.tag = '';
    mount(tagSel, h('option', { value: '' }, 'All tags'), tags.map(([t, n]) => h('option', { value: t, selected: t === view.tag }, `${t} (${n})`)));
    tagSel.hidden = !tags.length;
  };

  const quick = h('input', { class: 'input input-fr', placeholder: 'Quick add: la maison = house', 'aria-label': 'Quick add a word', autocomplete: 'off', spellcheck: 'false', lang: 'fr' });
  const quickForm = h('form', { class: 'quick-add', onSubmit: (e) => {
    e.preventDefault();
    const { words: parsedWords } = parseWordList(quick.value);
    if (!parsedWords.length) return;
    if (parsedWords.length > 1) { openImport({ text: quick.value }); quick.value = ''; return; }
    const { word, duplicate } = words.add(parsedWords[0]);
    if (duplicate) {
      toast(`${displayWord(word)} is already in your words.`, { action: { label: 'Edit', onClick: () => openWordForm(word) } });
      return;
    }
    quick.value = '';
    toast(`Added ${displayWord(word)}.`, { action: { label: 'Edit', onClick: () => openWordForm(words.find(word.id)) } });
  } }, quick, button('Add', { type: 'submit', icon: 'plus' }), button('More fields', { kind: 'ghost', onClick: () => openWordForm(null, { ...parseWordList(quick.value).words[0] }) }));

  const toggle = (id, on) => {
    if (on) view.selected.add(id); else view.selected.delete(id);
    list.querySelector(`[data-id="${CSS.escape(id)}"]`)?.classList.toggle('selected', on);
    drawBulk();
  };

  function drawSummary() {
    const st = store.get();
    const due = dueCounts(st.words, st.settings.review, Date.now(), introducedToday(st, dayKey())).total;
    summary.textContent = `${plural(st.words.length, 'word')}${due ? `, ${due} to study today` : ''}.`;
  }

  function drawBulk() {
    const n = view.selected.size;
    bulk.hidden = n === 0;
    allBox.checked = n > 0 && n >= filtered().length;
    if (!n) return;
    const ids = [...view.selected];
    const tagsInSelection = [...new Set(ids.flatMap((id) => words.find(id)?.tags || []))].sort();
    mount(bulk,
      h('strong', null, `${n} selected`),
      button('Add tag', { size: 'sm', icon: 'tag', onClick: async () => {
        const t = await askTag(`Tag ${plural(n, 'word')}`);
        if (t) { words.tag(ids, t, true); toast(`Tagged ${plural(n, 'word')} "${t}".`); }
      } }),
      tagsInSelection.length ? button('Remove tag', { size: 'sm', onClick: async () => {
        const t = await askTag('Remove a tag', tagsInSelection);
        if (t) { words.tag(ids, t, false); toast(`Removed "${t}".`); }
      } }) : null,
      button('Reset progress', { size: 'sm', onClick: async () => {
        const ok = await confirmDialog({ title: `Reset ${plural(n, 'word')}?`, message: 'They will start again as new cards. Their review history is lost.', confirm: 'Reset' });
        if (ok) { words.resetProgress(ids); toast(`Reset ${plural(n, 'word')}.`); }
      } }),
      button('Delete', { size: 'sm', icon: 'trash', onClick: () => { view.selected.clear(); deleteWithUndo(ids); } }),
      h('span', { class: 'grow' }),
      button('Clear selection', { size: 'sm', kind: 'ghost', onClick: () => { view.selected.clear(); drawList(); } }));
  }

  function drawList() {
    const now = Date.now();
    const items = filtered();
    const present = new Set(words.all().map((w) => w.id));
    for (const id of view.selected) if (!present.has(id)) view.selected.delete(id);
    if (!words.all().length) {
      mount(list, h('div', { class: 'empty' },
        h('h2', null, 'No words yet'),
        h('p', null, 'Type a word above, import a list, or add words while reading.'),
        h('div', { class: 'cluster' },
          button(`Add the ${STARTER_SIZE} most common words`, { kind: 'primary', onClick: () => offerStarter(ctx) }),
          button('Import a list', { icon: 'upload', onClick: () => openImport() }))));
      mount(more);
    } else if (!items.length) {
      mount(list, h('div', { class: 'empty' }, h('h2', null, 'No words match'),
        button('Clear search and filters', { onClick: () => {
          Object.assign(view, { q: '', status: 'all', tag: '' });
          search.value = ''; statusSel.value = 'all'; tagSel.value = '';
          drawList();
        } })));
      mount(more);
    } else {
      mount(list, items.slice(0, view.limit).map((w) => row(w, now, toggle)));
      mount(more, items.length > view.limit
        ? button(`Show ${Math.min(PAGE, items.length - view.limit)} more of ${items.length - view.limit}`, { onClick: () => { view.limit += PAGE; drawList(); } })
        : (items.length > 20 ? h('span', { class: 'small muted' }, plural(items.length, 'word')) : null));
    }
    drawSummary();
    drawBulk();
  }

  allBox.addEventListener('change', () => {
    if (allBox.checked) for (const w of filtered()) view.selected.add(w.id);
    else view.selected.clear();
    drawList();
  });
  search.addEventListener('input', debounce(() => { view.q = search.value; view.limit = PAGE; drawList(); }, 120));
  statusSel.addEventListener('change', () => { view.status = statusSel.value; view.limit = PAGE; drawList(); });
  tagSel.addEventListener('change', () => { view.tag = tagSel.value; view.limit = PAGE; drawList(); });
  sortSel.addEventListener('change', () => { view.sort = sortSel.value; drawList(); });

  const exportBtn = button('Export', { icon: 'download', onClick: () => exportMenu(exportBtn) });
  mount(root, h('div', { class: 'page' },
    h('header', { class: 'page-head' },
      h('div', null, h('h1', null, 'Words'), summary),
      h('div', { class: 'cluster' },
        button('Import', { icon: 'upload', onClick: () => openImport() }),
        exportBtn,
        button('Add word', { kind: 'primary', icon: 'plus', onClick: () => openWordForm(null) }))),
    quickForm,
    h('div', { class: 'toolbar' },
      h('label', { class: 'check', title: 'Select all shown words' }, allBox),
      h('div', { class: 'search' }, icon('search'), search),
      statusSel, tagSel, sortSel),
    list,
    more,
    bulk));

  fillTags();
  drawList();

  const offWords = store.on('words', () => { fillTags(); drawList(); });
  const offAll = store.on('*', (detail) => { if (detail?.reset) { fillTags(); drawList(); } });

  // Links from other screens: #/words?add=1, ?import=1, ?focus=search
  const clean = () => history.replaceState(null, '', '#/words');
  if (params.starter) { clean(); offerStarter(ctx); }
  else if (params.add) { clean(); openWordForm(null, params.source ? { source: params.source } : {}); }
  else if (params.import) { clean(); openImport(); }
  else if (params.focus === 'search') { clean(); search.focus(); }
  else if (params.q) search.focus();

  return () => { offWords(); offAll(); };
}
