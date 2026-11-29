// Small helpers shared by every module. No DOM access here, so the pure
// modules that import this file can run under Node for tests.

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// A study day starts at 4 a.m. local time, so a late-night session still
// counts for the day it started.
export const ROLLOVER_HOUR = 4;

export function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function pad(n) { return String(n).padStart(2, '0'); }

/** 'YYYY-MM-DD' of the study day that contains `ts`. */
export function dayKey(ts = Date.now()) {
  const d = new Date(ts - ROLLOVER_HOUR * HOUR);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local Date at noon for a day key (noon avoids DST edge cases). */
export function keyToDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

export function addDays(key, n) {
  const d = keyToDate(key);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function daysBetween(a, b) {
  return Math.round((keyToDate(b) - keyToDate(a)) / DAY);
}

/** Timestamp when the study day containing `ts` ends. */
export function endOfDay(ts = Date.now()) {
  const d = keyToDate(dayKey(ts));
  d.setDate(d.getDate() + 1);
  d.setHours(ROLLOVER_HOUR, 0, 0, 0);
  return d.getTime();
}

/** Compact interval label for grade buttons: 1m, 10m, 1d, 4d, 3.5mo, 1.2y */
export function formatInterval(ms) {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))}m`;
  if (ms < DAY) return `${Math.round(ms / HOUR)}h`;
  const days = ms / DAY;
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${trim1(days / 30)}mo`;
  return `${trim1(days / 365)}y`;
}

function trim1(n) { return String(Math.round(n * 10) / 10); }

/** "now", "in 10 min", "tomorrow", "in 4 days", "3 days overdue" */
export function formatDue(due, now = Date.now()) {
  if (due == null) return '';
  const diff = due - now;
  if (Math.abs(diff) < MINUTE) return 'now';
  if (diff < 0) {
    const days = daysBetween(dayKey(due), dayKey(now));
    if (days <= 0) return 'due now';
    return days === 1 ? '1 day overdue' : `${days} days overdue`;
  }
  if (diff < HOUR) return `in ${Math.round(diff / MINUTE)} min`;
  const days = daysBetween(dayKey(now), dayKey(due));
  if (days === 0) return `in ${Math.max(1, Math.round(diff / HOUR))} h`;
  if (days === 1) return 'tomorrow';
  if (days < 45) return `in ${days} days`;
  if (days < 365) return `in ${Math.round(days / 30)} months`;
  return `in ${trim1(days / 365)} years`;
}

export function relTime(ts, now = Date.now()) {
  if (!ts) return '';
  const diff = now - ts;
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.round(diff / MINUTE)} min ago`;
  const days = daysBetween(dayKey(ts), dayKey(now));
  if (days === 0) return `${Math.round(diff / HOUR)} h ago`;
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function debounce(fn, ms = 200) {
  let t;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

export function shuffle(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

export function download(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files?.[0] || null), { once: true });
    input.click();
  });
}

// API keys are stored with the same XOR + base64 scheme as earlier versions
// so keys saved before the rewrite still decode. This hides keys from a
// casual look at storage; it is not encryption.
const KEY_SECRET = 'frenmot-key-v1';

export function obfuscate(plain) {
  if (!plain) return '';
  const bytes = new TextEncoder().encode(plain);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i] ^ KEY_SECRET.charCodeAt(i % KEY_SECRET.length));
  }
  return btoa(bin);
}

export function deobfuscate(encoded) {
  if (!encoded) return '';
  try {
    const bin = atob(encoded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i) ^ KEY_SECRET.charCodeAt(i % KEY_SECRET.length);
    }
    return new TextDecoder().decode(out);
  } catch {
    return '';
  }
}
