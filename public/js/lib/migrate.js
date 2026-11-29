// State schema, defaults and migration from earlier versions. Pure.
//
// Version 3 (this file) replaced the v1/v2 state written by the first
// versions of the app. Migration keeps every word, its review progress,
// documents, chat history and activity days.

import { uuid, clamp } from './util.js';
import { newCard, DEFAULT_REVIEW } from './srs.js';
import { countWords } from './french.js';

export const VERSION = 3;
export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const POS = ['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'preposition', 'conjunction', 'phrase', 'other'];
export const ORIGINS = ['manual', 'starter', 'reader', 'tutor', 'import'];

// Model ids the old app used as defaults. A provider still set to one of
// these was never customized, so it moves to the current default instead.
const LEGACY_DEFAULT_MODELS = {
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
  groq: 'llama-3.3-70b-versatile'
};

export function defaultState(now = Date.now()) {
  return {
    version: VERSION,
    createdAt: now,
    updatedAt: now,
    profile: { name: '', level: 'A2' },
    settings: {
      theme: 'system',
      review: { ...DEFAULT_REVIEW, learningSteps: [...DEFAULT_REVIEW.learningSteps], relearningSteps: [...DEFAULT_REVIEW.relearningSteps] },
      practice: { strictAccents: false, length: 20 },
      speech: { voice: '', rate: 0.9 },
      ai: { provider: '', providers: {} }
    },
    words: [],
    docs: [],
    chat: { mode: 'ask', messages: [] },
    log: { days: {} },
    stats: { lifetimeReviews: 0, lifetimeCorrect: 0 },
    meta: { notices: [], starterAdded: false, lastBackupAt: null, migratedFrom: null, migratedAt: null },
    sync: emptySync()
  };
}

/** Account sync bookkeeping (see syncmerge.js). */
export function emptySync() {
  return { uid: null, email: '', cursor: 0, lastSync: null, settingsM: 0, dirty: {}, tomb: {} };
}

// ---------- Field normalizers ----------

export function normalizePos(p) {
  const v = String(p ?? '').trim().toLowerCase();
  const map = { verbe: 'verb', nom: 'noun', adjectif: 'adjective', adj: 'adjective', adverbe: 'adverb', adv: 'adverb', expression: 'phrase', idiom: 'phrase', pronom: 'pronoun', 'préposition': 'preposition', conjonction: 'conjunction', n: 'noun', v: 'verb' };
  const out = map[v] || v;
  return POS.includes(out) ? out : '';
}

export function normalizeGender(g) {
  const v = String(g ?? '').trim().toLowerCase();
  if (['m', 'masc', 'masculine', 'masculin', 'le', 'nm'].includes(v)) return 'm';
  if (['f', 'fem', 'feminine', 'féminin', 'feminin', 'la', 'nf'].includes(v)) return 'f';
  return '';
}

export function normalizeTags(tags) {
  const list = Array.isArray(tags) ? tags : String(tags ?? '').split(/[,;]/);
  const out = [];
  for (const t of list) {
    const v = String(t ?? '').trim().replace(/^#/, '').replace(/\s+/g, ' ').slice(0, 40);
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out.slice(0, 20);
}

function str(v, max = 2000) {
  return String(v ?? '').trim().slice(0, max);
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeCard(c, now = Date.now()) {
  if (!c || typeof c !== 'object') return newCard(now);
  const state = ['new', 'learning', 'review', 'relearning'].includes(c.state) ? c.state : 'new';
  const card = {
    state,
    step: Math.max(0, Math.round(num(c.step, 0))),
    ease: clamp(num(c.ease, DEFAULT_REVIEW.startingEase), 1.3, 5),
    interval: Math.max(0, Math.round(num(c.interval, 0))),
    due: num(c.due, now),
    reps: Math.max(0, Math.round(num(c.reps, 0))),
    lapses: Math.max(0, Math.round(num(c.lapses, 0))),
    last: c.last == null ? null : num(c.last, null)
  };
  if (state === 'review' && card.interval < 1) card.interval = 1;
  return card;
}

/** Clean a v3 word object. Returns null when it has no French text. */
export function normalizeWord(w, now = Date.now()) {
  if (!w || typeof w !== 'object') return null;
  const source = str(w.source, 300);
  if (!source) return null;
  const word = {
    id: typeof w.id === 'string' && w.id ? w.id : uuid(),
    source,
    target: str(w.target, 500),
    pos: normalizePos(w.pos),
    gender: normalizeGender(w.gender),
    example: str(w.example, 1000),
    notes: str(w.notes, 4000),
    tags: normalizeTags(w.tags),
    origin: ORIGINS.includes(w.origin) ? w.origin : 'manual',
    created: num(w.created, now),
    updated: num(w.updated, num(w.created, now)),
    card: normalizeCard(w.card, now)
  };
  // Sync stamp: when this word last changed on any device.
  word.m = num(w.m, Math.max(word.updated, Number(word.card.last) || 0));
  if (typeof w.lang === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(w.lang) && w.lang !== 'fr') word.lang = w.lang;
  return word;
}

function normalizeDocMeta(d, now) {
  if (!d || typeof d !== 'object' || typeof d.id !== 'string') return null;
  return {
    id: d.id,
    title: str(d.title, 200) || 'Untitled',
    kind: d.kind === 'pdf' ? 'pdf' : 'text',
    pages: Math.max(0, Math.round(num(d.pages, 0))),
    chars: Math.max(0, Math.round(num(d.chars, 0))),
    words: Math.max(0, Math.round(num(d.words, 0))),
    added: num(d.added, now),
    opened: d.opened == null ? null : num(d.opened, null),
    pos: Math.max(0, num(d.pos, 0)),
    summary: str(d.summary, 20000)
  };
}

function mergeDefaults(target, defaults) {
  if (Array.isArray(defaults)) return Array.isArray(target) ? target : defaults;
  if (defaults && typeof defaults === 'object') {
    const src = target && typeof target === 'object' && !Array.isArray(target) ? target : {};
    const out = { ...src };
    for (const k of Object.keys(defaults)) out[k] = mergeDefaults(src[k], defaults[k]);
    return out;
  }
  // A null default means "no value yet": keep whatever primitive is stored.
  if (defaults === null) return target === undefined || (target !== null && typeof target === 'object') ? null : target;
  return target === undefined || target === null || typeof target !== typeof defaults ? defaults : target;
}

/** Fill defaults and sanitize a v3 state (also used on every load). */
export function normalizeV3(input, now = Date.now()) {
  const base = defaultState(now);
  const s = mergeDefaults(input, base);
  s.version = VERSION;
  s.settings.ai.providers = typeof input?.settings?.ai?.providers === 'object' && input.settings.ai.providers ? { ...input.settings.ai.providers } : {};
  if (!['system', 'light', 'dark'].includes(s.settings.theme)) s.settings.theme = 'system';
  if (!LEVELS.includes(s.profile.level)) s.profile.level = 'A2';
  const r = s.settings.review;
  r.newPerDay = clamp(Math.round(num(r.newPerDay, DEFAULT_REVIEW.newPerDay)), 0, 999);
  r.maxReviews = clamp(Math.round(num(r.maxReviews, DEFAULT_REVIEW.maxReviews)), 1, 9999);
  if (!['fr-en', 'en-fr', 'both'].includes(r.direction)) r.direction = 'fr-en';
  const seen = new Set();
  s.words = (Array.isArray(input?.words) ? input.words : [])
    .map((w) => normalizeWord(w, now))
    .filter((w) => {
      if (!w) return false;
      if (seen.has(w.id)) w.id = uuid();
      seen.add(w.id);
      return true;
    });
  s.docs = (Array.isArray(input?.docs) ? input.docs : []).map((d) => normalizeDocMeta(d, now)).filter(Boolean);
  s.chat.messages = (Array.isArray(input?.chat?.messages) ? input.chat.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-200);
  if (!s.log.days || typeof s.log.days !== 'object' || Array.isArray(s.log.days)) s.log.days = {};
  if (!Array.isArray(s.meta.notices)) s.meta.notices = [];
  for (const k of ['dirty', 'tomb']) {
    const v = s.sync[k];
    s.sync[k] = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  return s;
}

// ---------- Legacy (v1/v2) ----------

/** Review progress from the first version of the app, as a v3 card. */
export function legacyCard(srs, now = Date.now()) {
  if (!srs || typeof srs !== 'object') return newCard(now);
  const correct = Math.max(0, num(srs.correct, 0));
  const incorrect = Math.max(0, num(srs.incorrect, 0));
  const ease = clamp(num(srs.ease, 2.5), 1.3, 3.5);
  const due = num(srs.dueAt, now);
  const last = srs.lastReviewedAt ? num(srs.lastReviewedAt, null) : null;
  const answered = correct + incorrect;
  if (srs.status === 'new' || (!last && answered === 0)) return { ...newCard(now), ease };
  if (srs.status === 'learning' || num(srs.interval, 0) < 1) {
    return { state: 'learning', step: 0, ease, interval: 0, due, reps: answered, lapses: incorrect, last };
  }
  return { state: 'review', step: 0, ease, interval: Math.max(1, Math.round(num(srs.interval, 1))), due, reps: answered, lapses: incorrect, last };
}

function legacyWord(w, lang, now) {
  if (!w || typeof w !== 'object') return null;
  const source = str(w.source, 300);
  if (!source) return null;
  const notes = [];
  for (const part of [w.definition, w.conjugation, w.notes]) {
    const v = str(part, 2000);
    if (v && !notes.includes(v)) notes.push(v);
  }
  const example = str(w.example || (Array.isArray(w.examples) ? w.examples[0] : ''), 1000);
  const word = normalizeWord({
    id: w.id,
    source,
    target: w.target,
    pos: w.pos,
    gender: w.gender,
    example,
    notes: notes.join('\n'),
    tags: w.tags,
    origin: { manual: 'manual', ai: 'tutor', pdf: 'reader', preloaded: 'import' }[w.sourceType] || 'manual',
    created: num(w.createdAt, now),
    updated: num(w.updatedAt, num(w.createdAt, now)),
    lang: lang && lang !== 'fr' ? lang : undefined
  }, now);
  if (word) word.card = legacyCard(w.srs, now);
  return word;
}

function fromLegacy(old, now) {
  const s = defaultState(now);
  const notices = [];
  const os = old.settings && typeof old.settings === 'object' ? old.settings : {};
  const lang = typeof os.targetLang === 'string' ? os.targetLang : (old.user?.targetLang || 'fr');

  s.profile.name = str(old.user?.name, 60);
  if (['light', 'dark', 'system'].includes(os.theme)) s.settings.theme = os.theme;
  if (os.srs && Number.isFinite(Number(os.srs.newPerDay))) s.settings.review.newPerDay = clamp(Math.round(Number(os.srs.newPerDay)), 0, 999);
  if (os.srs && Number.isFinite(Number(os.srs.easyBonus))) s.settings.review.easyBonus = clamp(Number(os.srs.easyBonus), 1, 2);

  const providers = os.providers && typeof os.providers === 'object' ? os.providers : {};
  for (const id of ['openai', 'gemini', 'groq']) {
    const p = providers[id];
    if (!p || typeof p !== 'object') continue;
    const model = typeof p.model === 'string' && p.model !== LEGACY_DEFAULT_MODELS[id] ? p.model : '';
    if (!p.keyEnc && !p.baseUrl && !model) continue;
    s.settings.ai.providers[id] = { keyEnc: typeof p.keyEnc === 'string' ? p.keyEnc : '', model, baseUrl: str(p.baseUrl, 300) };
  }
  if (providers.nvidia?.keyEnc) {
    notices.push({ id: 'nvidia-removed', text: 'NVIDIA is no longer offered as an assistant provider because its API rejects requests made from web pages, so it never worked here. Your saved NVIDIA key was discarded.' });
  }
  const withKey = Object.keys(s.settings.ai.providers).filter((id) => s.settings.ai.providers[id].keyEnc);
  s.settings.ai.provider = withKey.includes(os.defaultProvider) ? os.defaultProvider : (withKey[0] || '');
  if (os.proxy?.enabled && os.proxy?.url) {
    notices.push({ id: 'proxy-removed', text: `The server proxy setting was removed. If ${str(os.proxy.url, 200)} accepts OpenAI-style requests, add it under Settings as a custom provider.` });
  }
  if (lang !== 'fr') {
    notices.push({ id: 'lang', text: 'Frenmot now focuses on French. Your existing words were kept and are still read aloud in their original language.' });
  }

  const ids = new Set();
  for (const w of Array.isArray(old.vocab) ? old.vocab : []) {
    const word = legacyWord(w, lang, now);
    if (!word) continue;
    if (ids.has(word.id)) word.id = uuid();
    ids.add(word.id);
    s.words.push(word);
  }

  const docs = [];
  for (const p of Array.isArray(old.pdfs) ? old.pdfs : []) {
    if (!p || typeof p.text !== 'string') continue;
    const id = typeof p.id === 'string' && p.id ? p.id : uuid();
    s.docs.push({ id, title: str(p.name, 200) || 'Untitled document', kind: 'pdf', pages: Math.max(0, Math.round(num(p.pages, 0))), chars: p.text.length, words: countWords(p.text), added: num(p.addedAt, now), opened: null, pos: 0, summary: str(p.summary, 20000) });
    docs.push({ id, text: p.text });
  }
  const saved = (Array.isArray(old.savedSummaries) ? old.savedSummaries : [])
    .filter((x) => x && typeof x.content === 'string' && x.content.trim())
    .filter((x) => !s.docs.some((d) => d.id === x.docId && d.summary.trim() === x.content.trim()));
  if (saved.length) {
    const id = uuid();
    const text = saved.map((x) => `${str(x.docName, 200) || 'Document'}\n\n${x.content.trim()}`).join('\n\n\n');
    s.docs.push({ id, title: 'Saved summaries', kind: 'text', pages: 0, chars: text.length, words: countWords(text), added: now, opened: null, pos: 0, summary: '' });
    docs.push({ id, text });
  }

  s.chat.messages = (Array.isArray(old.chat?.messages) ? old.chat.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-100)
    .map((m) => ({ id: typeof m.id === 'string' ? m.id : uuid(), role: m.role, content: m.content, ts: num(m.ts, now) }));

  for (const e of Array.isArray(old.stats?.weekHistory) ? old.stats.weekHistory : []) {
    if (!e || typeof e.day !== 'string') continue;
    s.log.days[e.day] = { r: num(e.reviewed, 0), c: num(e.correct, 0), n: 0, p: 0, a: num(e.added, 0) };
  }
  for (const day of Array.isArray(old.review?.activeDays) ? old.review.activeDays : []) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const e = s.log.days[day] || (s.log.days[day] = { r: 0, c: 0, n: 0, p: 0, a: 0 });
    if (!e.r) e.legacy = 1;
  }
  s.stats.lifetimeReviews = num(old.review?.totalReviews, 0);
  s.stats.lifetimeCorrect = num(old.review?.correctReviews, 0);

  s.meta.migratedFrom = num(old.version, 1) || 1;
  s.meta.migratedAt = now;
  s.meta.notices = notices;
  return { state: s, docs, fromVersion: s.meta.migratedFrom };
}

/** What kind of data is this? 'v3', 'legacy', 'words' or null. */
export function detect(input) {
  if (Array.isArray(input)) return input.some((x) => x && typeof x === 'object' && (x.source || x.word || x.front)) ? 'words' : null;
  if (!input || typeof input !== 'object') return null;
  if (Number(input.version) >= 3 && Array.isArray(input.words)) return 'v3';
  if (Array.isArray(input.vocab) || (input.settings && 'user' in input)) return 'legacy';
  return null;
}

/** Migrate any known state shape to the current version.
 *  Returns { state, docs, fromVersion }; docs are document texts that live
 *  outside the state (in IndexedDB). */
export function migrate(input, { now = Date.now() } = {}) {
  const kind = detect(input);
  if (kind === 'v3') return { state: normalizeV3(input, now), docs: [], fromVersion: Number(input.version) };
  if (kind === 'legacy') return fromLegacy(input, now);
  return { state: defaultState(now), docs: [], fromVersion: null };
}

/** Newest timestamp anywhere in a state of any version. Used to pick the
 *  fresher copy when localStorage and IndexedDB disagree. */
export function latestTimestamp(s) {
  let max = 0;
  const bump = (v) => {
    const n = Number(v);
    if (Number.isFinite(n) && n > max && n < 1e14) max = n;
  };
  if (!s || typeof s !== 'object') return 0;
  bump(s.updatedAt);
  for (const w of [...(Array.isArray(s.vocab) ? s.vocab : []), ...(Array.isArray(s.words) ? s.words : [])]) {
    bump(w?.updatedAt); bump(w?.updated); bump(w?.createdAt); bump(w?.created);
    bump(w?.srs?.lastReviewedAt); bump(w?.card?.last);
  }
  for (const p of [...(Array.isArray(s.pdfs) ? s.pdfs : []), ...(Array.isArray(s.docs) ? s.docs : [])]) { bump(p?.addedAt); bump(p?.added); }
  for (const m of Array.isArray(s.chat?.messages) ? s.chat.messages : []) bump(m?.ts);
  for (const x of Array.isArray(s.savedSummaries) ? s.savedSummaries : []) bump(x?.savedAt);
  return max;
}

/** Of two copies of the same data, return the fresher one (or the only one). */
export function pickFresher(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  const ta = latestTimestamp(a);
  const tb = latestTimestamp(b);
  if (ta !== tb) return ta > tb ? a : b;
  const na = (a.words || a.vocab || []).length;
  const nb = (b.words || b.vocab || []).length;
  return nb > na ? b : a;
}
