// Activity log and statistics. Pure functions over state.
//
// state.log.days maps a study-day key to counters:
//   r  answers in review sessions     c  of those, Hard/Good/Easy
//   n  new cards introduced           p  practice answers
//   a  words added
// Days imported from the old app without counters carry `legacy: 1`.

import { dayKey, addDays, keyToDate, DAY } from './util.js';
import { statusOf, isDue } from './srs.js';

export function emptyDay() {
  return { r: 0, c: 0, n: 0, p: 0, a: 0 };
}

/** Return today's (or `key`'s) log entry, creating it. Mutates state. */
export function touchDay(state, key = dayKey()) {
  const days = state.log.days;
  if (!days[key]) days[key] = emptyDay();
  return days[key];
}

export function dayEntry(state, key = dayKey()) {
  return state.log.days[key] || emptyDay();
}

/** New cards introduced today, minus any extra allowance granted with
 *  "learn more new cards today" (stored as `x`). */
export function introducedToday(state, key = dayKey()) {
  const e = state.log.days[key];
  return e ? Math.max(0, (e.n || 0) - (e.x || 0)) : 0;
}

export function studied(entry) {
  if (!entry) return false;
  return (entry.r || 0) + (entry.p || 0) > 0 || !!entry.legacy;
}

/** Consecutive study days ending today, or yesterday if today has no
 *  activity yet (the streak is still alive until the day ends). */
export function streak(state, today = dayKey()) {
  const days = state.log.days;
  const studiedToday = studied(days[today]);
  let d = studiedToday ? today : addDays(today, -1);
  let current = 0;
  while (studied(days[d])) {
    current++;
    d = addDays(d, -1);
  }
  return { current, studiedToday };
}

export function longestStreak(state) {
  const keys = Object.keys(state.log.days).filter((k) => studied(state.log.days[k])).sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const k of keys) {
    run = prev && addDays(prev, 1) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = k;
  }
  return best;
}

/** Grid for the activity heatmap: `weeks` columns of 7 days (Mon to Sun),
 *  the last column holding today. */
export function heatmap(state, today = dayKey(), weeks = 18) {
  const t = keyToDate(today);
  const weekday = (t.getDay() + 6) % 7; // Monday = 0
  const start = addDays(today, -weekday - (weeks - 1) * 7);
  const cells = [];
  let max = 0;
  for (let i = 0; i < weeks * 7; i++) {
    const key = addDays(start, i);
    const e = state.log.days[key];
    const count = e ? (e.r || 0) + (e.p || 0) : 0;
    const future = key > today;
    if (!future) max = Math.max(max, count);
    cells.push({ key, count, future, legacy: !!e?.legacy });
  }
  for (const cell of cells) {
    if (cell.future) cell.level = 0;
    else if (cell.count === 0) cell.level = cell.legacy ? 1 : 0;
    else cell.level = Math.max(1, Math.min(4, Math.ceil((cell.count / Math.max(max, 1)) * 4)));
  }
  return { cells, max, start };
}

/** Review cards due on each of the next `days` days. Day 0 includes
 *  overdue cards and learning cards due today. */
export function forecast(words, now = Date.now(), days = 7) {
  const today = dayKey(now);
  const out = [];
  for (let i = 0; i < days; i++) out.push({ key: addDays(today, i), count: 0 });
  for (const w of words) {
    const c = w.card;
    if (!c || c.state === 'new') continue;
    const key = dayKey(c.due);
    if (key <= today) { out[0].count++; continue; }
    const idx = Math.round((keyToDate(key) - keyToDate(today)) / DAY);
    if (idx > 0 && idx < days) out[idx].count++;
  }
  return out;
}

export function collection(words) {
  const out = { total: words.length, new: 0, learning: 0, review: 0, known: 0 };
  for (const w of words) out[statusOf(w.card)]++;
  return out;
}

export function retention(state, today = dayKey(), days = 30) {
  let reviews = 0;
  let correct = 0;
  for (let i = 0; i < days; i++) {
    const e = state.log.days[addDays(today, -i)];
    if (!e) continue;
    reviews += e.r || 0;
    correct += e.c || 0;
  }
  return { reviews, correct, pct: reviews ? Math.round((correct / reviews) * 100) : null };
}

/** Time of the next card that becomes due after `now`, or null. */
export function nextDue(words, now = Date.now()) {
  let best = null;
  for (const w of words) {
    const c = w.card;
    if (!c || c.state === 'new' || isDue(c, now)) continue;
    const t = c.state === 'review' ? Math.max(c.due, now) : c.due;
    if (best == null || t < best) best = t;
  }
  return best;
}

/** Drop log entries older than `keepDays` to keep the state small. */
export function pruneLog(state, today = dayKey(), keepDays = 800) {
  const cutoff = addDays(today, -keepDays);
  for (const k of Object.keys(state.log.days)) if (k < cutoff) delete state.log.days[k];
}
