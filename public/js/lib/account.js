// Optional account: sign in to keep words and progress in sync across
// devices. The app never depends on it; everything keeps working offline
// and signed out. Merge rules live in syncmerge.js, the Firebase calls in
// firebase.js (loaded only when needed).

import * as store from './store.js';
import { debounce } from './util.js';
import { confirmDialog, toast } from './ui.js';
import {
  applyRemoteWords, wordDoc, markPushed, localMeta, mergeMeta, applyMeta,
  adoptLocal, switchAccount, stable, emptySync
} from './syncmerge.js';

const OVERLAP = 60_000;       // re-read a minute of changes in case of late commits
const IDLE_SYNC = 5 * 60_000; // while the app is open and visible

let backend = null;
let loading = null;
let factory = () => import('./firebase.js').then((m) => m.connect());

let phase = 'off'; // off | loading | out | in | unavailable
let user = null;
let syncing = false;
let lastError = '';
const listeners = new Set();

export function status() {
  const s = store.get().sync;
  return { phase, email: user?.email || '', linkedEmail: s.email, syncing, error: lastError, lastSync: s.lastSync };
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  const st = status();
  for (const fn of listeners) {
    try { fn(st); } catch (err) { console.error(err); }
  }
}

const MESSAGES = {
  'auth/configuration-not-found': 'Sign-in is not switched on for this site yet.',
  'auth/operation-not-allowed': 'This sign-in method is not switched on for this site yet.',
  'auth/unauthorized-domain': 'Sign-in does not work from this address. Use frenmot.web.app.',
  'auth/popup-blocked': 'The browser blocked the sign-in window. Allow pop-ups for this site, then try again, or use email.',
  'auth/operation-not-supported-in-this-environment': 'Google sign-in does not work in this window. Open Frenmot in your browser, or use email.',
  'auth/invalid-credential': 'That email and password do not match an account.',
  'auth/wrong-password': 'That email and password do not match an account.',
  'auth/user-not-found': 'That email and password do not match an account.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/missing-password': 'Enter your password.',
  'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
  'auth/weak-password': 'Choose a longer password, at least 8 characters.',
  'auth/password-does-not-meet-requirements': 'Choose a longer password, at least 8 characters.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'auth/network-request-failed': 'No connection. Try again when you are online.',
  'auth/requires-recent-login': 'For safety, sign out, sign in again, then repeat this.',
  'auth/user-disabled': 'This account has been disabled.',
  'permission-denied': 'The server refused access to your synced data. Sign out and sign in again.',
  unavailable: 'The sync server cannot be reached. Changes will be sent later.'
};
const SILENT = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled']);

export function describe(err) {
  const code = err?.code || '';
  if (MESSAGES[code]) return MESSAGES[code];
  if (!navigator.onLine) return 'You are offline. Changes will be sent when you reconnect.';
  console.error(err);
  return 'Something went wrong talking to the sync server. Try again in a moment.';
}

/** Load the SDK and start listening for the signed-in user. Safe to call often. */
export function load() {
  if (!loading) {
    if (phase === 'off' || phase === 'unavailable') { phase = 'loading'; changed(); }
    loading = factory().then((b) => {
      backend = b;
      b.onAuth((u) => { handleUser(u).catch((err) => { lastError = describe(err); changed(); }); });
      return b;
    }).catch((err) => {
      loading = null;
      phase = 'unavailable';
      lastError = navigator.onLine ? 'Sign-in could not be loaded. Check your connection or browser extensions.' : 'Sign-in needs a connection. Your words are safe on this device.';
      console.warn(err);
      changed();
      throw err;
    });
  }
  return loading;
}

async function handleUser(u) {
  user = u;
  lastError = '';
  if (!u) { phase = 'out'; changed(); return; }
  const s = store.get();
  if (s.sync.uid && s.sync.uid !== u.uid) {
    const ok = await confirmDialog({
      title: 'Switch accounts on this browser?',
      message: `The words here are synced with ${s.sync.email || 'another account'}. Signing in as ${u.email || 'this account'} replaces them with that account’s words. ${s.sync.email || 'The other account'} keeps its own copy.`,
      confirm: 'Switch account',
      danger: true
    });
    if (user !== u) return;
    if (!ok) { await backend.signOut(); return; }
    store.update((st) => switchAccount(st, u), 'words', { sync: true });
  } else if (!s.sync.uid) {
    store.update((st) => adoptLocal(st, u), 'sync');
  } else if (u.email && s.sync.email !== u.email) {
    store.update((st) => { st.sync.email = u.email; }, 'sync');
  }
  phase = 'in';
  changed();
  await syncNow();
}

// ---------- Sync ----------

let running = null;
let again = false;

/** Pull changes, merge, then send local changes. Resolves when done. */
export function syncNow() {
  if (phase !== 'in' || !user || !backend) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    syncing = true;
    changed();
    const u = user;
    try {
      // 1. Words changed on other devices.
      const cursor = store.get().sync.cursor || 0;
      const docs = await backend.getWords(u.uid, cursor ? cursor - OVERLAP : 0);
      if (user !== u) return;
      const st = store.get();
      const wordsChanged = applyRemoteWords(st, docs);
      st.sync.cursor = docs.reduce((max, d) => Math.max(max, d.t || 0), cursor);
      store.update(() => {}, wordsChanged ? 'words' : 'sync', { sync: true });

      // 2. Settings, activity log and totals.
      const remote = await backend.getMeta(u.uid);
      if (user !== u) return;
      const merged = mergeMeta(localMeta(store.get()), remote);
      if (applyMeta(store.get(), merged)) store.update(() => {}, 'settings', { sync: true });
      if (!remote || stable(remote) !== stable(merged)) await backend.putMeta(u.uid, merged);

      // 3. Local changes.
      const now = store.get();
      const items = [];
      for (const id of Object.keys(now.sync.dirty)) {
        const doc = wordDoc(now, id);
        if (doc) items.push({ id, doc });
        else delete now.sync.dirty[id];
      }
      if (items.length) {
        await backend.putWords(u.uid, items);
        if (user !== u) return;
        markPushed(store.get(), items.map((i) => [i.id, i.doc.m]));
      }
      store.update((x) => { x.sync.lastSync = Date.now(); }, 'sync', { sync: true });
      lastError = '';
    } catch (err) {
      lastError = describe(err);
    } finally {
      syncing = false;
      running = null;
      changed();
      if (again) { again = false; syncNow(); }
    }
  })();
  return running;
}

const syncSoon = debounce(() => { syncNow(); }, 8000);

// Topics that never touch synced data.
const LOCAL_ONLY = new Set(['sync', 'docs', 'chat', 'reading']);

// ---------- Sign-in actions (called from the account section) ----------

function needBackend() {
  if (backend) return backend;
  throw Object.assign(new Error('not loaded'), { code: 'auth/network-request-failed' });
}

async function run(fn) {
  try {
    lastError = '';
    return await fn();
  } catch (err) {
    if (SILENT.has(err?.code)) return null;
    lastError = describe(err);
    changed();
    throw Object.assign(new Error(lastError), { code: err?.code });
  }
}

/** Must be called directly from a click handler. */
export function signInGoogle() {
  if (backend) return run(() => backend.signInGoogle());
  return run(async () => (await load()).signInGoogle());
}

export const signInEmail = (email, password) => run(async () => (await load()).signInEmail(email, password));
export const createAccount = (email, password) => run(async () => (await load()).createAccount(email, password));
export const resetPassword = (email) => run(async () => (await load()).resetPassword(email));

export async function signOut() {
  await run(async () => {
    await syncNow();
    await needBackend().signOut();
  });
}

/** Delete the synced copy and the sign-in. Words on this device stay. */
export async function deleteAccount() {
  const u = user;
  if (!u) return false;
  return run(async () => {
    await needBackend().deleteAll(u.uid);
    store.update((st) => { st.sync = emptySync(); for (const w of st.words) st.sync.dirty[w.id] = 1; }, 'sync');
    try {
      await backend.deleteUser();
    } catch (err) {
      if (err?.code === 'auth/requires-recent-login') {
        await backend.signOut();
        toast('Your synced data is deleted. To remove the sign-in too, sign in again and repeat.', { duration: 8000 });
        return true;
      }
      throw err;
    }
    return true;
  });
}

// ---------- Startup ----------

let started = false;

export function start() {
  if (started) return;
  started = true;
  store.on('*', (detail, topic) => {
    if (LOCAL_ONLY.has(topic) || detail?.sync) return;
    // "Delete all data" unlinks this browser: sign out so nothing comes back.
    if (detail?.reset && !store.get().sync.uid && user && backend) { backend.signOut(); return; }
    if (phase === 'in') syncSoon();
  });
  const visible = () => document.visibilityState === 'visible';
  document.addEventListener('visibilitychange', () => {
    if (visible() && phase === 'in' && Date.now() - (store.get().sync.lastSync || 0) > 30_000) syncNow();
  });
  window.addEventListener('online', () => {
    if (phase === 'in') syncNow();
    // Started offline before the sign-in code was cached: try again now.
    else if (phase === 'unavailable' && store.get().sync.uid) load().catch(() => {});
  });
  setInterval(() => { if (visible() && phase === 'in') syncNow(); }, IDLE_SYNC);
  // Someone who signed in before gets the SDK at startup; everyone else only
  // when they open the account section.
  if (store.get().sync.uid) load().catch(() => {});
}

/** For tests: replace Firebase with a stand-in backend before start(). */
export function useBackend(make) {
  factory = async () => make();
}
