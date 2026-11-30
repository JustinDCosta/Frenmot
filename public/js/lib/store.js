// Application state and persistence.
//
// The state is saved to IndexedDB and mirrored to localStorage. On boot the
// fresher of the two copies wins, so a failed localStorage write (quota)
// can never shadow newer data in IndexedDB. Document texts (PDFs, pasted
// articles) are large and live in their own IndexedDB store.
//
// Data from the first version of the app (localStorage "frenmot:state",
// IndexedDB "frenmot-db") is migrated once and left in place untouched.

import { openDb, openExisting, idbGet, idbPut, idbDelete, idbClear } from './idb.js';
import { migrate, defaultState, detect, pickFresher } from './migrate.js';
import { debounce } from './util.js';
import { syncAfterRestore } from './syncmerge.js';

const LS_KEY = 'frenmot.v3';
const LS_THEME = 'frenmot.theme';
const LS_DOC_PREFIX = 'frenmot.doc.';
const DB_NAME = 'frenmot';
const LEGACY_LS = 'frenmot:state';
const LEGACY_DB = 'frenmot-db';

let db = null;
let state = null;
let dirty = false;
let storageOk = true;
const listeners = new Map();

export function get() { return state; }

export function on(topic, fn) {
  if (!listeners.has(topic)) listeners.set(topic, new Set());
  listeners.get(topic).add(fn);
  return () => listeners.get(topic)?.delete(fn);
}

export function emit(topic, detail) {
  for (const t of new Set([topic, '*'])) {
    for (const fn of listeners.get(t) || []) {
      try { fn(detail, topic); } catch (err) { console.error(err); }
    }
  }
}

function readLs(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function openMain() {
  return openDb(DB_NAME, 1, (d) => {
    if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs');
  });
}

/** Load (or create, or migrate) the state. Resolves to a status object. */
export async function init({ now = Date.now() } = {}) {
  db = await openMain();
  const fromLs = readLs(LS_KEY);
  const fromDb = db ? await idbGet(db, 'kv', 'state') : null;
  const current = pickFresher(detect(fromDb) === 'v3' ? fromDb : null, detect(fromLs) === 'v3' ? fromLs : null);
  if (current) {
    state = migrate(current, { now }).state;
    // If one copy was stale or missing, write the fresher one back to both.
    if (fromLs?.updatedAt !== fromDb?.updatedAt) {
      dirty = true;
      persistSoon();
    }
    return { status: 'loaded' };
  }

  const legacyLs = readLs(LEGACY_LS);
  const legacyDb = await openExisting(LEGACY_DB);
  const legacyIdb = legacyDb ? await idbGet(legacyDb, 'kv', 'frenmot:state') : null;
  legacyDb?.close();
  const legacy = pickFresher(detect(legacyIdb) === 'legacy' ? legacyIdb : null, detect(legacyLs) === 'legacy' ? legacyLs : null);
  if (legacy) {
    const result = migrate(legacy, { now });
    state = result.state;
    for (const d of result.docs) await putDoc(d.id, d.text);
    dirty = true;
    flush();
    return { status: 'migrated', from: result.fromVersion };
  }

  state = defaultState(now);
  return { status: 'new' };
}

function persist() {
  if (!state) return;
  dirty = false;
  state.updatedAt = Date.now();
  let json = null;
  try {
    json = JSON.stringify(state);
    localStorage.setItem(LS_KEY, json);
    localStorage.setItem(LS_THEME, state.settings.theme);
    storageOk = true;
  } catch {
    // localStorage is full or blocked. IndexedDB below still has a copy and
    // the newer timestamp, so it wins on the next load.
    storageOk = !!db;
  }
  if (db) {
    idbPut(db, 'kv', 'state', state).then((ok) => {
      if (!ok && json === null) storageOk = false;
    });
  }
}

const persistSoon = debounce(persist, 300);

/** Mutate the state inside `fn`, then save and notify `topic` listeners. */
export function update(fn, topic = '*', detail) {
  const result = fn(state);
  dirty = true;
  persistSoon();
  emit(topic, detail);
  return result;
}

export function flush() {
  persistSoon.cancel();
  if (dirty) persist();
}

export function healthy() { return storageOk; }

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

// ---------- Document texts ----------

export async function getDoc(id) {
  if (db) {
    const text = await idbGet(db, 'docs', id);
    if (typeof text === 'string') return text;
  }
  try { return localStorage.getItem(LS_DOC_PREFIX + id); } catch { return null; }
}

export async function putDoc(id, text) {
  if (db && await idbPut(db, 'docs', id, text)) return true;
  try {
    localStorage.setItem(LS_DOC_PREFIX + id, text);
    return true;
  } catch {
    return false;
  }
}

export async function deleteDoc(id) {
  if (db) await idbDelete(db, 'docs', id);
  try { localStorage.removeItem(LS_DOC_PREFIX + id); } catch { /* ignore */ }
}

// ---------- Backup, restore, reset ----------

export async function exportBackup() {
  flush();
  const docs = [];
  for (const d of state.docs) {
    const text = await getDoc(d.id);
    if (typeof text === 'string') docs.push({ id: d.id, text });
  }
  return {
    app: 'frenmot',
    format: 2,
    exportedAt: Date.now(),
    backup: { state, docs }
  };
}

/** Classify a parsed JSON file. Returns { kind, payload } or throws. */
export function classifyImport(data) {
  if (data && typeof data === 'object' && !Array.isArray(data) && data.app === 'frenmot' && data.format === 2) {
    const backup = data.backup;
    if (!backup || detect(backup.state) !== 'v3') {
      throw new Error('This backup file is damaged: its state is missing.');
    }
    return { kind: 'backup', payload: backup };
  }
  if (data && typeof data === 'object' && !Array.isArray(data) && data.app === 'frenmot' && data.state) {
    if (detect(data.state) !== 'v3') throw new Error('This backup file is damaged: its state is missing.');
    return { kind: 'backup', payload: data };
  }
  const kind = detect(data);
  if (kind === 'v3') return { kind: 'backup', payload: { state: data, docs: [] } };
  if (kind === 'legacy') return { kind: 'legacy', payload: data };
  if (kind === 'words') return { kind: 'words', payload: data };
  throw new Error('This file is not a Frenmot backup or word list.');
}

/** Replace everything with a backup (or a state file from the old app). */
export async function restore({ kind, payload }) {
  const now = Date.now();
  let next;
  let docs;
  if (kind === 'backup') {
    next = migrate(payload.state, { now }).state;
    docs = (Array.isArray(payload.docs) ? payload.docs : []).filter((d) => d && typeof d.id === 'string' && typeof d.text === 'string');
    next.docs = next.docs.filter((meta) => docs.some((d) => d.id === meta.id));
  } else if (kind === 'legacy') {
    const r = migrate(payload, { now });
    next = r.state;
    docs = r.docs;
  } else {
    throw new Error('Use word import for word lists.');
  }
  // Keep this browser's account link; the restored words replace the account's.
  next.sync = syncAfterRestore(state.sync, state.words, next.words, now);
  if (db) await idbClear(db, 'docs');
  for (const d of docs) await putDoc(d.id, d.text);
  state = next;
  dirty = true;
  flush();
  emit('*', { reset: true });
}

/** Delete everything, including data left by the first version of the app. */
export async function reset() {
  if (db) {
    await idbClear(db, 'docs');
    await idbClear(db, 'kv');
  }
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('frenmot')) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
  try { indexedDB.deleteDatabase(LEGACY_DB); } catch { /* ignore */ }
  state = defaultState(Date.now());
  dirty = true;
  flush();
  emit('*', { reset: true });
}

export async function storageEstimate() {
  try {
    const est = await navigator.storage?.estimate?.();
    const persisted = await navigator.storage?.persisted?.();
    return { usage: est?.usage ?? null, quota: est?.quota ?? null, persisted: !!persisted };
  } catch {
    return { usage: null, quota: null, persisted: false };
  }
}

export async function requestPersistence() {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return !!(await navigator.storage?.persist?.());
  } catch {
    return false;
  }
}
