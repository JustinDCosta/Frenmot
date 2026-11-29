// Entry point: loads the state, builds the navigation and routes between
// screens. Each screen module exports render(root, params, ctx) and may
// return a cleanup function.

import * as store from './lib/store.js';
import { h, icon, $, mount } from './lib/dom.js';
import { toast, openMenu, openDialog } from './lib/ui.js';
import { dueCounts } from './lib/srs.js';
import { introducedToday } from './lib/stats.js';
import { dayKey } from './lib/util.js';
import * as account from './lib/account.js';

const ROUTES = [
  { id: 'today', label: 'Today', icon: 'today', tab: true, load: () => import('./views/today.js') },
  { id: 'review', label: 'Review', icon: 'review', tab: true, load: () => import('./views/review.js') },
  { id: 'words', label: 'Words', icon: 'words', tab: true, load: () => import('./views/words.js') },
  { id: 'read', label: 'Read', icon: 'read', tab: true, load: () => import('./views/read.js') },
  { id: 'practice', label: 'Practice', icon: 'practice', load: () => import('./views/practice.js') },
  { id: 'verbs', label: 'Verbs', icon: 'verbs', load: () => import('./views/verbs.js') },
  { id: 'tutor', label: 'Tutor', icon: 'tutor', load: () => import('./views/tutor.js') },
  { id: 'settings', label: 'Settings', icon: 'settings', load: () => import('./views/settings.js') }
];

const routeById = (id) => ROUTES.find((r) => r.id === id);

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  return { id: path || 'today', params };
}

export function navigate(id, params) {
  const qs = params ? new URLSearchParams(params).toString() : '';
  const target = `#/${id}${qs ? `?${qs}` : ''}`;
  if (location.hash === target) render();
  else location.hash = target;
}

const FEATURES = new Set(['starter']);

const ctx = {
  navigate,
  has: (id) => !!routeById(id) || FEATURES.has(id),
  refresh: () => refreshBadges()
};

// ---------- Theme ----------

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

export function applyTheme() {
  const pref = store.get().settings.theme;
  const mode = pref === 'system' ? (darkQuery.matches ? 'dark' : 'light') : pref;
  document.documentElement.dataset.theme = mode;
  try { localStorage.setItem('frenmot.theme', pref); } catch { /* ignore */ }
}
darkQuery.addEventListener?.('change', () => applyTheme());

// ---------- Navigation ----------

function navLink(route, cls) {
  return h('a', { href: `#/${route.id}`, class: cls, dataset: { route: route.id } },
    icon(route.icon),
    h('span', null, route.label),
    route.id === 'review' ? h('span', { class: 'count', dataset: { badge: 'due' } }) : null);
}

function buildNav() {
  const nav = $('#nav');
  mount(nav, ROUTES.map((r) => navLink(r)));

  const tabs = $('#tabs');
  const primary = ROUTES.filter((r) => r.tab);
  const rest = ROUTES.filter((r) => !r.tab);
  mount(tabs, primary.map((r) => navLink(r)));
  if (rest.length) {
    const more = h('button', { type: 'button', 'aria-label': 'More' }, icon('menu'), h('span', null, 'More'));
    more.addEventListener('click', () => openMenu(more, rest.map((r) => ({ label: r.label, icon: r.icon, onClick: () => navigate(r.id) }))));
    tabs.append(more);
  }
  tabs.style.gridTemplateColumns = `repeat(${primary.length + (rest.length ? 1 : 0)}, 1fr)`;
}

function setActive(id) {
  for (const a of document.querySelectorAll('[data-route]')) {
    if (a.dataset.route === id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

export function refreshBadges() {
  const s = store.get();
  const { total } = dueCounts(s.words, s.settings.review, Date.now(), introducedToday(s, dayKey()));
  for (const el of document.querySelectorAll('[data-badge="due"]')) el.textContent = total ? String(total) : '';
}

// ---------- Account link ----------

function accountLink(compact) {
  const el = h('a', { href: '#/settings?section=account', class: compact ? 'btn btn-sm btn-icon top-account' : 'side-account' });
  const draw = (st) => {
    const signedIn = st.phase === 'in';
    const label = signedIn ? st.email : 'Sign in to sync';
    el.title = signedIn ? `${st.email}${st.error ? ` · ${st.error}` : st.syncing ? ' · syncing' : ''}` : 'Sign in to sync across devices';
    el.setAttribute('aria-label', signedIn ? `Account: ${st.email}` : 'Sign in to sync');
    el.classList.toggle('has-error', signedIn && !!st.error);
    if (compact) mount(el, signedIn ? h('span', { class: 'avatar' }, st.email.slice(0, 1).toUpperCase()) : icon('user'));
    else mount(el, signedIn ? h('span', { class: 'avatar' }, st.email.slice(0, 1).toUpperCase()) : icon('user'), h('span', { class: 'side-account-label' }, label), signedIn ? h('span', { class: `sync-dot${st.syncing ? ' busy' : ''}${st.error ? ' bad' : ''}`, 'aria-hidden': 'true' }) : null);
  };
  draw(account.status());
  account.subscribe(draw);
  return el;
}

// ---------- Router ----------

let cleanup = null;
let renderToken = 0;

async function render() {
  const token = ++renderToken;
  const { id, params } = parseHash();
  const route = routeById(id);
  if (!route) { navigate('today'); return; }
  let mod;
  try {
    mod = await route.load();
  } catch (err) {
    console.error(err);
    toast('That screen failed to load. Check your connection and try again.', { kind: 'error' });
    return;
  }
  if (token !== renderToken) return;
  if (typeof cleanup === 'function') {
    try { cleanup(); } catch (err) { console.error(err); }
  }
  cleanup = null;
  setActive(route.id);
  document.title = route.id === 'today' ? 'Frenmot' : `${route.label} · Frenmot`;
  const main = $('#main');
  mount(main);
  window.scrollTo(0, 0);
  cleanup = (mod.default || mod).render(main, params, ctx) || null;
  refreshBadges();
}

// ---------- Shortcuts ----------

function typingTarget(el) {
  return el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

function showShortcuts() {
  const rows = [
    ['?', 'Show this list'],
    ['n', 'Add a word'],
    ['/', 'Search words'],
    ['Space or Enter', 'Reveal the answer, then answer Good (review)'],
    ['1 2 3 4', 'Again, Hard, Good, Easy (review)'],
    ['u', 'Undo the last answer (review)'],
    ['e', 'Edit the current card (review)'],
    ['s', 'Play the word (review, practice)']
  ];
  openDialog({
    title: 'Keyboard shortcuts',
    body: h('dl', { class: 'kv' }, rows.flatMap(([k, v]) => [h('dt', null, h('kbd', null, k)), h('dd', null, v)])),
    actions: [{ label: 'Close', kind: 'primary' }]
  });
}

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typingTarget(e.target)) return;
  if (document.querySelector('dialog[open]')) return;
  if (e.key === '?') { e.preventDefault(); showShortcuts(); }
  else if (e.key === 'n' && ctx.has('words')) { e.preventDefault(); openAddWord(); }
  else if (e.key === '/' && ctx.has('words')) { e.preventDefault(); navigate('words', { focus: 'search' }); }
});

export async function openAddWord(prefill) {
  if (!ctx.has('words')) return;
  const { openWordForm } = await import('./views/wordform.js');
  openWordForm(null, prefill);
}

// ---------- Boot ----------

async function boot() {
  let result;
  try {
    result = await store.init();
  } catch (err) {
    console.error(err);
    mount($('#main'), h('div', { class: 'page-narrow empty' },
      h('h2', null, 'Frenmot could not open its storage'),
      h('p', null, 'Your browser blocked local storage for this site. Private windows and some privacy settings do this. Allow site data and reload.')));
    return;
  }
  applyTheme();
  buildNav();
  const addBtn = $('#add-word');
  if (ctx.has('words')) addBtn.addEventListener('click', () => openAddWord());
  else addBtn.hidden = true;
  $('#top-add').hidden = !ctx.has('words');
  $('.side-foot').prepend(accountLink(false));
  $('#top-add').before(accountLink(true));
  $('#top-add').addEventListener('click', () => openAddWord());

  store.on('*', (detail) => {
    refreshBadges();
    if (detail?.reset) { applyTheme(); render(); }
  });
  store.on('settings', applyTheme);
  window.addEventListener('hashchange', render);
  // Due counts change as time passes even without edits.
  setInterval(refreshBadges, 60_000);

  // Offline support. Skipped where service workers are unavailable (file://, some private windows).
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline support unavailable:', err));
  }

  if (result.status === 'migrated') {
    toast('Your words and progress were moved to the new version of Frenmot.');
  }
  await render();
  account.start();
}

boot();
