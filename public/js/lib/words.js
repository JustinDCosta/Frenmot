// Word collection operations. Every change goes through the store so it
// is saved and listeners on the 'words' topic re-render.

import * as store from './store.js';
import { uuid, dayKey } from './util.js';
import { newCard, statusOf } from './srs.js';
import { lookupKey } from './french.js';
import { normalizeWord, normalizeTags } from './migrate.js';
import { touchDay } from './stats.js';
import { touch, bury } from './syncmerge.js';

let indexCache = null;
store.on('words', () => { indexCache = null; });
store.on('*', (detail) => { if (detail?.reset) indexCache = null; });

export function all() {
  return store.get().words;
}

export function find(id) {
  return all().find((w) => w.id === id) || null;
}

/** Map of lookup key -> word for fast matching (reader, duplicates). */
export function index() {
  if (!indexCache) {
    indexCache = new Map();
    for (const w of all()) {
      const k = lookupKey(w.source);
      if (k && !indexCache.has(k)) indexCache.set(k, w);
    }
  }
  return indexCache;
}

export function findByText(text) {
  const k = lookupKey(text);
  return k ? index().get(k) || null : null;
}

function build(partial, origin, now, keepProgress = false) {
  return normalizeWord({
    ...partial,
    id: uuid(),
    origin: partial.origin || origin,
    created: now,
    updated: now,
    card: keepProgress && partial.card ? partial.card : newCard(now),
    m: now
  }, now);
}

/** Add one word. Returns { word, duplicate } and does not add duplicates. */
export function add(partial, { origin = 'manual' } = {}) {
  const existing = findByText(partial.source || '');
  if (existing) return { word: existing, duplicate: true };
  const now = Date.now();
  const word = build(partial, origin, now);
  if (!word) throw new Error('A word needs its French text.');
  store.update((s) => {
    s.words.unshift(word);
    touch(s, word, now);
    touchDay(s, dayKey(now)).a += 1;
  }, 'words', { added: [word.id] });
  return { word, duplicate: false };
}

/** Add many words, skipping duplicates (within the list too). With
 *  keepProgress, review progress included in the list (JSON exports) is kept. */
export function addMany(list, { origin = 'import', tag, keepProgress = false } = {}) {
  const now = Date.now();
  const seen = new Set(index().keys());
  const fresh = [];
  let skipped = 0;
  list.forEach((partial, i) => {
    const key = lookupKey(partial?.source || '');
    if (!key || seen.has(key)) { skipped++; return; }
    seen.add(key);
    // Keep list order for "oldest first" new-card order.
    const word = build({ ...partial, tags: tag ? [...normalizeTags(partial.tags), tag] : partial.tags }, origin, now + i, keepProgress);
    if (word) fresh.push(word); else skipped++;
  });
  if (fresh.length) {
    store.update((s) => {
      s.words.unshift(...fresh.slice().reverse());
      for (const w of fresh) touch(s, w, now);
      touchDay(s, dayKey(now)).a += fresh.length;
    }, 'words', { added: fresh.map((w) => w.id) });
  }
  return { added: fresh.length, skipped, words: fresh };
}

export function update(id, patch) {
  let updated = null;
  store.update((s) => {
    const i = s.words.findIndex((w) => w.id === id);
    if (i < 0) return;
    const merged = normalizeWord({ ...s.words[i], ...patch, id, card: s.words[i].card, created: s.words[i].created, updated: Date.now() });
    if (merged) { s.words[i] = updated = merged; touch(s, merged); }
  }, 'words', { updated: [id] });
  return updated;
}

/** Remove words; returns the removed words with their positions (for undo). */
export function remove(ids) {
  const set = new Set(ids);
  const removed = [];
  store.update((s) => {
    s.words.forEach((w, i) => { if (set.has(w.id)) removed.push({ word: w, index: i }); });
    s.words = s.words.filter((w) => !set.has(w.id));
    for (const { word } of removed) bury(s, word.id);
  }, 'words', { removed: ids });
  return removed;
}

export function restore(removed) {
  store.update((s) => {
    for (const { word, index: i } of removed.slice().sort((a, b) => a.index - b.index)) {
      if (!s.words.some((w) => w.id === word.id)) {
        s.words.splice(Math.min(i, s.words.length), 0, word);
        touch(s, word);
      }
    }
  }, 'words', { restored: removed.map((r) => r.word.id) });
}

export function resetProgress(ids) {
  const set = new Set(ids);
  const now = Date.now();
  store.update((s) => {
    for (const w of s.words) if (set.has(w.id)) { w.card = newCard(now); w.updated = now; touch(s, w, now); }
  }, 'words', { updated: ids });
}

export function tag(ids, name, on = true) {
  const set = new Set(ids);
  const [clean] = normalizeTags([name]);
  if (!clean) return;
  store.update((s) => {
    for (const w of s.words) {
      if (!set.has(w.id)) continue;
      const has = w.tags.some((t) => t.toLowerCase() === clean.toLowerCase());
      if (on && !has) w.tags.push(clean);
      if (!on && has) w.tags = w.tags.filter((t) => t.toLowerCase() !== clean.toLowerCase());
      w.updated = Date.now();
      touch(s, w);
    }
  }, 'words', { updated: ids });
}

export function allTags() {
  const counts = new Map();
  for (const w of all()) for (const t of w.tags) counts.set(t, (counts.get(t) || 0) + 1);
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr'));
}

export function setCard(id, card) {
  store.update((s) => {
    const w = s.words.find((x) => x.id === id);
    if (w) { w.card = card; touch(s, w); }
  }, 'progress');
}

export const STATUS_LABEL = { new: 'New', learning: 'Learning', review: 'Reviewing', known: 'Known' };

export function status(word) {
  return statusOf(word.card);
}
