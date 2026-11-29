// Toasts, dialogs, menus and popovers.

import { h, icon, button } from './dom.js';

export function toast(message, { action, kind = '', duration = 4000 } = {}) {
  const root = document.getElementById('toasts');
  if (!root) return () => {};
  const el = h('div', { class: `toast ${kind}`.trim(), role: kind === 'error' ? 'alert' : 'status' }, h('span', null, message));
  let timer;
  const dismiss = () => { clearTimeout(timer); el.remove(); };
  if (action) {
    el.append(h('button', { type: 'button', onClick: () => { dismiss(); action.onClick(); } }, action.label));
  }
  root.append(el);
  timer = setTimeout(dismiss, action ? Math.max(duration, 7000) : duration);
  return dismiss;
}

/**
 * Modal dialog built on <dialog>. `actions` render in the footer:
 * { label, kind, onClick(close) } — returning false from onClick keeps it open.
 * Returns { close, el, body, foot }.
 */
export function openDialog({ title, body, actions = [], left = [], wide = false, onClose, form = false } = {}) {
  const dlg = h('dialog', { class: wide ? 'wide' : '', 'aria-label': title });
  const bodyEl = h('div', { class: 'dlg-body' });
  if (body) bodyEl.append(body);
  const foot = h('div', { class: 'dlg-foot' });
  const close = (value) => { if (dlg.open) dlg.close(value ?? ''); };

  if (left.length) foot.append(h('div', { class: 'left' }, left));
  for (const a of actions) {
    const btn = button(a.label, {
      kind: a.kind || '',
      type: a.submit ? 'submit' : 'button',
      onClick: a.submit ? null : async () => {
        const r = await a.onClick?.(close);
        if (r !== false) close(a.value ?? a.label);
      }
    });
    if (a.id) btn.id = a.id;
    foot.append(btn);
  }

  const inner = form ? h('form', { class: 'dlg', method: 'dialog', novalidate: true }) : h('div', { class: 'dlg' });
  inner.append(
    h('div', { class: 'dlg-head' },
      h('h2', null, title),
      button('', { kind: 'ghost', size: 'sm', icon: 'close', title: 'Close', onClick: () => close('cancel') })),
    bodyEl,
    actions.length || left.length ? foot : null);
  dlg.append(inner);

  dlg.addEventListener('close', () => {
    onClose?.(dlg.returnValue);
    dlg.remove();
  });
  // Clicking the backdrop closes the dialog.
  dlg.addEventListener('mousedown', (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) close('cancel');
  });
  document.body.append(dlg);
  dlg.showModal();
  return { close, el: dlg, body: bodyEl, foot, form: form ? inner : null };
}

export function confirmDialog({ title, message, confirm = 'Confirm', danger = false, cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    let answered = false;
    openDialog({
      title,
      body: typeof message === 'string' ? h('p', null, message) : message,
      actions: [
        { label: cancel, kind: 'ghost', onClick: () => { answered = true; resolve(false); } },
        { label: confirm, kind: danger ? 'danger' : 'primary', onClick: () => { answered = true; resolve(true); } }
      ],
      onClose: () => { if (!answered) resolve(false); }
    });
  });
}

let openMenuEl = null;

function closeMenu() {
  openMenuEl?.remove();
  openMenuEl = null;
  document.removeEventListener('mousedown', onAway, true);
  document.removeEventListener('keydown', onMenuKey, true);
}
function onAway(e) { if (openMenuEl && !openMenuEl.contains(e.target)) closeMenu(); }
function onMenuKey(e) { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); } }

/** Small popup menu anchored to `anchor`. items: { label, icon, danger, onClick } or 'sep'. */
export function openMenu(anchor, items) {
  closeMenu();
  const menu = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (it === 'sep') { menu.append(h('hr')); continue; }
    menu.append(h('button', {
      type: 'button',
      role: 'menuitem',
      class: it.danger ? 'danger' : '',
      onClick: () => { closeMenu(); it.onClick(); }
    }, it.icon ? icon(it.icon) : null, it.label));
  }
  document.body.append(menu);
  placeNear(menu, anchor.getBoundingClientRect());
  openMenuEl = menu;
  setTimeout(() => {
    document.addEventListener('mousedown', onAway, true);
    document.addEventListener('keydown', onMenuKey, true);
  });
  menu.querySelector('button')?.focus();
  return closeMenu;
}

/** Position an absolutely positioned element below (or above) a rect. */
export function placeNear(el, rect, gap = 6) {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  el.style.left = '0px';
  el.style.top = '0px';
  const w = el.offsetWidth;
  const ht = el.offsetHeight;
  let left = rect.left + window.scrollX;
  left = Math.max(8 + window.scrollX, Math.min(left, window.scrollX + vw - w - 8));
  let top = rect.bottom + window.scrollY + gap;
  if (rect.bottom + gap + ht > vh && rect.top - gap - ht > 0) top = rect.top + window.scrollY - gap - ht;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

/** Popover card near a rect; closes on outside click or Escape. */
export function popover(rect, content, { onClose } = {}) {
  const el = h('div', { class: 'pop', role: 'dialog' }, content);
  document.body.append(el);
  placeNear(el, rect, 8);
  const close = () => {
    el.remove();
    document.removeEventListener('mousedown', away, true);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('resize', close);
    onClose?.();
  };
  const away = (e) => { if (!el.contains(e.target) && !e.target.closest?.('.tok')) close(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => {
    document.addEventListener('mousedown', away, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', close);
  });
  return { el, close, reposition: () => placeNear(el, rect, 8) };
}

export function spinner() {
  return h('span', { class: 'spinner', role: 'status', 'aria-label': 'Loading' });
}
