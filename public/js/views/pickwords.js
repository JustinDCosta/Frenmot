// Dialog that lets the learner choose which suggested words to add.

import * as words from '../lib/words.js';
import { h } from '../lib/dom.js';
import { openDialog, toast } from '../lib/ui.js';
import { displayWord } from '../lib/french.js';
import { normalizeWord } from '../lib/migrate.js';
import { plural } from '../lib/util.js';

export function pickWordsDialog(rows, { title = 'Add words', origin = 'import', tag, intro } = {}) {
  const clean = rows.map((r) => normalizeWord(r)).filter(Boolean);
  const items = clean.map((w) => ({ w, existing: words.findByText(w.source) }));
  const boxes = [];
  const list = h('ul', { class: 'pick-list' }, items.map(({ w, existing }, i) => {
    const box = h('input', { type: 'checkbox', checked: !existing, disabled: !!existing });
    boxes[i] = box;
    return h('li', null, h('label', null, box, h('div', { class: 'grow' },
      h('div', null, h('span', { class: 'w', lang: 'fr' }, displayWord(w)), w.target ? h('span', { class: 'muted', style: { marginLeft: '10px' } }, w.target) : null,
        existing ? h('span', { class: 'tag', style: { marginLeft: '8px' } }, 'already saved') : null),
      w.example ? h('div', { class: 'small muted fr', lang: 'fr' }, w.example) : null,
      w.notes ? h('div', { class: 'small muted' }, w.notes) : null)));
  }));
  const count = () => boxes.filter((b) => b.checked && !b.disabled).length;
  const updateBtn = () => {
    const btn = document.getElementById('pick-add');
    if (btn) { const n = count(); btn.disabled = !n; btn.querySelector('span').textContent = n ? `Add ${plural(n, 'word')}` : 'Add'; }
  };
  list.addEventListener('change', updateBtn);
  openDialog({
    title,
    wide: true,
    body: h('div', { class: 'stack' }, intro ? h('p', { class: 'small muted' }, intro) : null,
      items.length ? list : h('p', { class: 'muted' }, 'Nothing to add.')),
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      { label: 'Add', kind: 'primary', id: 'pick-add', onClick: () => {
        const chosen = items.filter((_, i) => boxes[i].checked && !boxes[i].disabled).map(({ w }) => w);
        if (!chosen.length) return false;
        const { added } = words.addMany(chosen, { origin, tag });
        toast(`Added ${plural(added, 'word')}.`);
        return true;
      } }
    ]
  });
  updateBtn();
}
