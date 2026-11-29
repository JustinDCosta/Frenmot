// Add or edit a word in a dialog.

import * as words from '../lib/words.js';
import { h, field, select, accentBar, button } from '../lib/dom.js';
import { openDialog, toast, confirmDialog } from '../lib/ui.js';
import { POS, normalizeTags } from '../lib/migrate.js';
import { formatDue, relTime, plural } from '../lib/util.js';
import { displayWord } from '../lib/french.js';
import { impliedGender } from '../lib/importers.js';
import { statusOf } from '../lib/srs.js';
import { speak } from '../lib/speech.js';
import * as ai from '../lib/ai.js';

export const POS_LABELS = {
  '': 'Not set', noun: 'Noun', verb: 'Verb', adjective: 'Adjective', adverb: 'Adverb', pronoun: 'Pronoun',
  preposition: 'Preposition', conjunction: 'Conjunction', phrase: 'Phrase or expression', other: 'Other'
};

const STATUS_TEXT = { new: 'New, not studied yet', learning: 'Learning', review: 'Reviewing', known: 'Known' };

/** Delete words with an undo toast. */
export function deleteWithUndo(ids) {
  const removed = words.remove(ids);
  if (!removed.length) return;
  const label = removed.length === 1 ? `Deleted ${displayWord(removed[0].word)}.` : `Deleted ${plural(removed.length, 'word')}.`;
  toast(label, { action: { label: 'Undo', onClick: () => words.restore(removed) } });
}

export function openWordForm(word, prefill = {}, { onSaved } = {}) {
  const editing = !!word;
  const start = editing ? word : { source: '', target: '', pos: '', gender: '', example: '', notes: '', tags: [], ...prefill };

  const source = h('input', { class: 'input input-fr input-lg', value: start.source, required: true, autocomplete: 'off', spellcheck: 'false', lang: 'fr', maxlength: '300' });
  const target = h('input', { class: 'input', value: start.target, autocomplete: 'off', maxlength: '500' });
  const pos = select([['', POS_LABELS['']], ...POS.map((p) => [p, POS_LABELS[p]])], start.pos);
  const example = h('textarea', { class: 'input input-fr', rows: '2', lang: 'fr', maxlength: '1000' }, start.example);
  const notes = h('textarea', { class: 'input', rows: '2', maxlength: '4000' }, start.notes);
  const tagList = h('datalist', { id: `tags-${Math.random().toString(36).slice(2)}` }, words.allTags().map(([t]) => h('option', { value: t })));
  const tags = h('input', { class: 'input', value: (start.tags || []).join(', '), list: tagList.id, autocomplete: 'off', placeholder: 'travel, B1, verbs' });

  let gender = start.gender || '';
  const genderSeg = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Gender' });
  const drawGender = () => {
    genderSeg.replaceChildren(...[['m', 'Masculine'], ['f', 'Feminine'], ['', 'None']].map(([v, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(gender === v), onClick: () => { gender = v; drawGender(); } }, label)));
  };
  drawGender();

  const dup = h('div', { class: 'notice warn', hidden: true });
  const checkDup = () => {
    const found = words.findByText(source.value);
    if (found && (!editing || found.id !== word.id)) {
      dup.replaceChildren(h('p', { class: 'grow' }, `${displayWord(found)} is already in your words${found.target ? ` (${found.target})` : ''}.`),
        button('Edit it', { size: 'sm', onClick: () => { dlg.close(); openWordForm(found); } }));
      dup.hidden = false;
      return found;
    }
    dup.hidden = true;
    return null;
  };
  source.addEventListener('input', checkDup);
  source.addEventListener('blur', () => {
    const g = impliedGender(source.value);
    if (g && !gender) { gender = g; drawGender(); if (!pos.value) pos.value = 'noun'; }
  });

  const say = button('', { kind: 'ghost', icon: 'sound', title: 'Play pronunciation', onClick: () => speak(source.value) });

  const body = h('div', { class: 'stack' },
    h('div', { class: 'field' },
      h('label', { class: 'label', for: 'wf-source' }, 'French'),
      h('div', { class: 'input-group' }, Object.assign(source, { id: 'wf-source' }), say),
      accentBar(source)),
    dup,
    field('English', target, 'Separate alternatives with commas: to go, to leave.'),
    h('div', { class: 'field-row' },
      field('Part of speech', pos),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Gender (nouns)'), genderSeg)),
    h('div', { class: 'field' },
      h('label', { class: 'label', for: 'wf-example' }, 'Example sentence'),
      Object.assign(example, { id: 'wf-example' }),
      accentBar(example)),
    field('Notes', notes),
    field('Tags', tags, 'Separate tags with commas.'),
    tagList);

  if (ai.ready()) {
    const fill = button('Fill in the rest with the assistant', { size: 'sm', kind: 'ghost', icon: 'tutor', onClick: async () => {
      if (!source.value.trim()) { source.focus(); toast('Type the French word first.', { kind: 'error' }); return; }
      fill.disabled = true;
      try {
        const d = await ai.wordDetails(source.value.trim(), prefill.context || '');
        if (d.target && !target.value) target.value = d.target;
        if (d.pos && !pos.value && POS.includes(d.pos)) pos.value = d.pos;
        if ((d.gender === 'm' || d.gender === 'f') && !gender) { gender = d.gender; drawGender(); }
        if (d.example && !example.value) example.value = d.example;
        if (d.notes && !notes.value) notes.value = d.notes;
        toast('Filled in the empty fields. Check them before saving.');
      } catch (err) {
        toast(err.message, { kind: 'error' });
      } finally {
        fill.disabled = false;
      }
    } });
    body.insertBefore(h('div', null, fill), body.children[2]);
  }

  if (editing) {
    const c = word.card;
    const st = statusOf(c);
    body.append(h('div', { class: 'section', style: { marginTop: '8px' } },
      h('dl', { class: 'kv' },
        h('dt', null, 'Status'), h('dd', null, STATUS_TEXT[st]),
        st !== 'new' ? [h('dt', null, 'Next review'), h('dd', null, formatDue(c.due))] : null,
        c.reps ? [h('dt', null, 'Answered'), h('dd', null, `${plural(c.reps, 'time')}, forgotten ${plural(c.lapses, 'time')}`)] : null,
        h('dt', null, 'Added'), h('dd', null, relTime(word.created)))));
  }

  const collect = () => ({
    source: source.value.trim(),
    target: target.value.trim(),
    pos: pos.value,
    gender: gender,
    example: example.value.trim(),
    notes: notes.value.trim(),
    tags: normalizeTags(tags.value)
  });

  const reset = () => {
    for (const el of [source, target, example, notes]) el.value = '';
    pos.value = '';
    gender = '';
    drawGender();
    dup.hidden = true;
    source.focus();
  };

  const save = (another = false) => {
    const data = collect();
    if (!data.source) { source.focus(); toast('Type the French word first.', { kind: 'error' }); return false; }
    if (editing) {
      const conflict = checkDup();
      if (conflict) return false;
      words.update(word.id, data);
      toast(`Saved ${displayWord({ ...data })}.`);
      onSaved?.(words.find(word.id));
      return true;
    }
    const { word: added, duplicate } = words.add(data, { origin: prefill.origin || 'manual' });
    if (duplicate) { checkDup(); return false; }
    toast(`Added ${displayWord(added)}.`);
    onSaved?.(added);
    if (another) { reset(); return false; }
    return true;
  };

  const left = editing
    ? [
        button('Delete', { kind: 'danger', icon: 'trash', onClick: () => { dlg.close(); deleteWithUndo([word.id]); } }),
        word.card.state !== 'new' ? button('Reset progress', { kind: 'ghost', onClick: async () => {
          const ok = await confirmDialog({ title: 'Reset progress?', message: `${displayWord(word)} will start again as a new card.`, confirm: 'Reset' });
          if (ok) { words.resetProgress([word.id]); dlg.close(); toast('Progress reset.'); }
        } }) : null
      ].filter(Boolean)
    : [button('Save and add another', { kind: 'ghost', onClick: () => save(true) })];

  const dlg = openDialog({
    title: editing ? 'Edit word' : 'Add a word',
    body,
    form: true,
    left,
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      { label: editing ? 'Save' : 'Add word', kind: 'primary', submit: true }
    ]
  });
  dlg.form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (save(false)) dlg.close();
  });
  // Enter in a single-line field submits; Ctrl+Enter submits from textareas.
  dlg.form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.tagName === 'TEXTAREA') {
      e.preventDefault();
      dlg.form.requestSubmit();
    }
  });
  setTimeout(() => (prefill.source && !editing ? target : source).focus(), 30);
  if (!editing && start.source) checkDup();
  return dlg;
}

