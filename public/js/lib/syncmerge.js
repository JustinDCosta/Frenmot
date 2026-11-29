// Merge rules for account sync. Pure functions over the app state, so they
// run under node --test without Firebase.
//
// Words are synced one document each. Every local change stamps the word
// with `m` (this device's clock) and marks its id dirty; deletions leave a
// tombstone. A remote copy replaces the local one unless the local one has
// unsent changes and a newer stamp. Two different words with the same
// French text (the starter deck added on two devices, say) are merged by
// keeping the one with more reviews.
//
// The rest of the synced state (profile, review and practice settings,
// activity log, totals) travels as one document. Settings go to the newest
// stamp; the day log and totals take the larger value of each counter, so
// merging twice changes nothing.
//
// Never synced: API keys, chat history, texts and speech voice, which
// depend on the device or are too large for one document.

import { normalizeWord, emptySync } from './migrate.js';
import { lookupKey } from './french.js';

export { emptySync };

/** Record a local change to a word. */
export function touch(state, word, now = Date.now()) {
  word.m = Math.max(now, (word.m || 0) + 1);
  state.sync.dirty[word.id] = 1;
  delete state.sync.tomb[word.id];
}

/** Record a local deletion. */
export function bury(state, id, now = Date.now()) {
  state.sync.tomb[id] = now;
  state.sync.dirty[id] = 1;
}

/** JSON with sorted keys, so two equal objects always compare equal. */
export function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Positive when word a should be kept over word b. Same answer on every device. */
export function beats(a, b) {
  return ((a.card?.reps || 0) - (b.card?.reps || 0)) || ((a.m || 0) - (b.m || 0)) || (a.id < b.id ? 1 : -1);
}

/** The document written for a word or a tombstone. */
export function wordDoc(state, id) {
  const w = state.words.find((x) => x.id === id);
  if (w) {
    const { id: _id, ...rest } = w;
    return { w: JSON.parse(JSON.stringify(rest)), m: w.m || 0, del: false };
  }
  if (state.sync.tomb[id]) return { m: state.sync.tomb[id], del: true };
  return null;
}

/**
 * Apply word documents fetched from the account. Each item is
 * { id, m, del, w }. Mutates the state; returns whether any word changed.
 */
export function applyRemoteWords(state, docs, now = Date.now()) {
  const { dirty, tomb } = state.sync;
  const byId = new Map(state.words.map((w) => [w.id, w]));
  const byKey = new Map();
  for (const w of state.words) {
    const k = lookupKey(w.source);
    if (k && !byKey.has(k)) byKey.set(k, w);
  }
  let changed = false;
  const drop = (id) => {
    const w = byId.get(id);
    if (!w) return;
    byId.delete(id);
    const k = lookupKey(w.source);
    if (byKey.get(k) === w) byKey.delete(k);
    state.words = state.words.filter((x) => x.id !== id);
    changed = true;
  };

  for (const r of docs) {
    if (!r || typeof r.id !== 'string') continue;
    const id = r.id;
    const remoteM = Number(r.m) || 0;
    const local = byId.get(id);
    if (dirty[id]) {
      const localM = local ? local.m || 0 : tomb[id] || 0;
      if (remoteM <= localM) continue; // Ours is newer; it goes up on the next push.
    }

    if (r.del) {
      drop(id);
      delete dirty[id];
      delete tomb[id];
      continue;
    }

    const incoming = normalizeWord({ ...r.w, id, m: remoteM }, now);
    if (!incoming) continue;

    if (local) {
      if (stable(local) !== stable(incoming)) {
        state.words[state.words.indexOf(local)] = incoming;
        byId.set(id, incoming);
        const k = lookupKey(incoming.source);
        if (byKey.get(lookupKey(local.source)) === local) byKey.delete(lookupKey(local.source));
        if (k && !byKey.has(k)) byKey.set(k, incoming);
        changed = true;
      }
      delete dirty[id];
      delete tomb[id];
      continue;
    }

    const key = lookupKey(incoming.source);
    const twin = key ? byKey.get(key) : null;
    if (twin) {
      if (beats(incoming, twin) > 0) {
        drop(twin.id);
        bury(state, twin.id, now);
      } else {
        bury(state, id, Math.max(now, remoteM + 1));
        continue;
      }
    }
    state.words.unshift(incoming);
    byId.set(id, incoming);
    if (key) byKey.set(key, incoming);
    delete dirty[id];
    delete tomb[id];
    changed = true;
  }
  return changed;
}

/** After a successful push: forget what was sent, unless it changed meanwhile. */
export function markPushed(state, sent) {
  for (const [id, m] of sent) {
    const w = state.words.find((x) => x.id === id);
    const current = w ? w.m || 0 : state.sync.tomb[id] || 0;
    if (current !== m) continue;
    delete state.sync.dirty[id];
    if (!w) delete state.sync.tomb[id];
  }
}

// ---------- Everything else ----------

/** The synced part of the state other than words. */
export function localMeta(state) {
  const s = state.settings;
  return {
    profile: { ...state.profile },
    settings: { theme: s.theme, review: { ...s.review }, practice: { ...s.practice } },
    settingsM: state.sync.settingsM || 0,
    log: { days: state.log.days },
    stats: { ...state.stats },
    starterAdded: !!state.meta.starterAdded
  };
}

function isObj(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function mergeDays(a = {}, b = {}) {
  const out = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const da = isObj(a[key]) ? a[key] : {};
    const db = isObj(b[key]) ? b[key] : {};
    const day = {};
    for (const f of new Set([...Object.keys(da), ...Object.keys(db)])) {
      const n = Math.max(Number(da[f]) || 0, Number(db[f]) || 0);
      day[f] = n;
    }
    out[key] = day;
  }
  return out;
}

/** Combine the local and remote documents. `remote` may be null. */
export function mergeMeta(local, remote) {
  if (!isObj(remote)) return local;
  const remoteNewer = (Number(remote.settingsM) || 0) > (local.settingsM || 0) && isObj(remote.settings) && isObj(remote.profile);
  const pick = remoteNewer ? remote : local;
  const stats = {};
  for (const k of new Set([...Object.keys(local.stats || {}), ...Object.keys(isObj(remote.stats) ? remote.stats : {})])) {
    stats[k] = Math.max(Number(local.stats?.[k]) || 0, Number(remote.stats?.[k]) || 0);
  }
  return {
    profile: { ...pick.profile },
    settings: {
      theme: pick.settings.theme,
      review: { ...local.settings.review, ...(isObj(pick.settings.review) ? pick.settings.review : {}) },
      practice: { ...local.settings.practice, ...(isObj(pick.settings.practice) ? pick.settings.practice : {}) }
    },
    settingsM: remoteNewer ? Number(remote.settingsM) : local.settingsM || 0,
    log: { days: mergeDays(local.log?.days, isObj(remote.log) ? remote.log.days : {}) },
    stats,
    starterAdded: !!(local.starterAdded || remote.starterAdded)
  };
}

/** Write a merged document back into the state. Returns whether anything changed. */
export function applyMeta(state, merged) {
  if (stable(localMeta(state)) === stable(merged)) return false;
  state.profile = { ...state.profile, ...merged.profile };
  if (['system', 'light', 'dark'].includes(merged.settings.theme)) state.settings.theme = merged.settings.theme;
  state.settings.review = { ...state.settings.review, ...merged.settings.review };
  state.settings.practice = { ...state.settings.practice, ...merged.settings.practice };
  state.sync.settingsM = merged.settingsM;
  state.log.days = merged.log.days;
  state.stats = { ...state.stats, ...merged.stats };
  state.meta.starterAdded = merged.starterAdded;
  return true;
}

// ---------- Account changes ----------

/** First sign-in on this device: everything here goes up to the account. */
export function adoptLocal(state, user) {
  state.sync.uid = user.uid;
  state.sync.email = user.email || '';
  state.sync.cursor = 0;
  for (const w of state.words) state.sync.dirty[w.id] = 1;
}

/** A different account signed in: drop the previous account's synced data. */
export function switchAccount(state, user) {
  state.words = [];
  state.log = { days: {} };
  state.stats = { lifetimeReviews: 0, lifetimeCorrect: 0 };
  state.meta.starterAdded = false;
  state.sync = { ...emptySync(), uid: user.uid, email: user.email || '' };
}

/** Restoring a backup replaces the words, so the account must follow. */
export function syncAfterRestore(prevSync, prevWords, nextWords, now = Date.now()) {
  const sync = { ...emptySync(), ...prevSync, dirty: { ...prevSync.dirty }, tomb: { ...prevSync.tomb } };
  const keep = new Set(nextWords.map((w) => w.id));
  for (const w of prevWords) {
    if (!keep.has(w.id)) { sync.tomb[w.id] = now; sync.dirty[w.id] = 1; }
  }
  for (const w of nextWords) {
    w.m = now;
    sync.dirty[w.id] = 1;
    delete sync.tomb[w.id];
  }
  sync.settingsM = now;
  return sync;
}
