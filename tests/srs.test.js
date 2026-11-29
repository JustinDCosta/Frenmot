import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schedule, newCard, preview, isDue, dueCounts, statusOf, Session, DEFAULT_REVIEW } from '../public/js/lib/srs.js';
import { MINUTE, DAY, HOUR, formatInterval } from '../public/js/lib/util.js';

// Noon local time keeps day-boundary maths away from the 4 a.m. rollover.
const NOW = new Date(2026, 10, 18, 12, 0, 0).getTime();
const noFuzz = () => 0.5;

test('a new card climbs the learning steps and graduates', () => {
  let c = newCard(NOW);
  c = schedule(c, 2, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(c.state, 'learning');
  assert.equal(c.step, 1);
  assert.equal(c.due - NOW, 10 * MINUTE);
  c = schedule(c, 2, DEFAULT_REVIEW, NOW + 10 * MINUTE, noFuzz);
  assert.equal(c.state, 'review');
  assert.equal(c.interval, 1);
  assert.equal(c.reps, 2);
});

test('Again restarts the steps, Hard waits between the first two steps, Easy graduates at once', () => {
  const card = newCard(NOW);
  const again = schedule(card, 0, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(again.state, 'learning');
  assert.equal(again.due - NOW, 1 * MINUTE);
  const hard = schedule(card, 1, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(hard.due - NOW, 5.5 * MINUTE);
  const easy = schedule(card, 3, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(easy.state, 'review');
  assert.equal(easy.interval, 4);
});

test('review intervals grow by ease, Hard shrinks ease, Easy adds a bonus', () => {
  const card = { state: 'review', step: 0, ease: 2.5, interval: 10, due: NOW, reps: 5, lapses: 0, last: NOW - 10 * DAY };
  const good = schedule(card, 2, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(good.interval, 25);
  assert.equal(good.ease, 2.5);
  const hard = schedule(card, 1, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(hard.interval, 12);
  assert.equal(hard.ease, 2.35);
  const easy = schedule(card, 3, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(easy.interval, 33);
  assert.equal(easy.ease, 2.65);
});

test('answering late gives credit for the extra days remembered', () => {
  const card = { state: 'review', step: 0, ease: 2.5, interval: 10, due: NOW - 4 * DAY, reps: 5, lapses: 0, last: null };
  assert.equal(schedule(card, 2, DEFAULT_REVIEW, NOW, noFuzz).interval, 30);
});

test('forgetting a review card sends it to relearning and back at one day', () => {
  const card = { state: 'review', step: 0, ease: 2.5, interval: 40, due: NOW, reps: 8, lapses: 1, last: null };
  const lapsed = schedule(card, 0, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(lapsed.state, 'relearning');
  assert.equal(lapsed.lapses, 2);
  assert.equal(lapsed.ease, 2.3);
  assert.equal(lapsed.due - NOW, 10 * MINUTE);
  const back = schedule(lapsed, 2, DEFAULT_REVIEW, NOW + 10 * MINUTE, noFuzz);
  assert.equal(back.state, 'review');
  assert.equal(back.interval, 1);
});

test('ease never drops below 1.3 and intervals respect the maximum', () => {
  let card = { state: 'review', step: 0, ease: 1.35, interval: 3000, due: NOW, reps: 1, lapses: 0, last: null };
  card = schedule(card, 1, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(card.ease, 1.3);
  const long = schedule({ ...card, ease: 3 }, 3, DEFAULT_REVIEW, NOW, noFuzz);
  assert.equal(long.interval, DEFAULT_REVIEW.maxInterval);
});

test('schedule does not mutate its input', () => {
  const card = newCard(NOW);
  const copy = { ...card };
  schedule(card, 2, DEFAULT_REVIEW, NOW, noFuzz);
  assert.deepEqual(card, copy);
});

test('fuzz stays within five percent', () => {
  const card = { state: 'review', step: 0, ease: 2.5, interval: 40, due: NOW, reps: 1, lapses: 0, last: null };
  const low = schedule(card, 2, DEFAULT_REVIEW, NOW, () => 0).interval;
  const high = schedule(card, 2, DEFAULT_REVIEW, NOW, () => 0.999999).interval;
  assert.equal(low, 95);
  assert.equal(high, 105);
});

test('preview labels match the four buttons', () => {
  const labels = preview(newCard(NOW), DEFAULT_REVIEW, NOW).map(formatInterval);
  assert.deepEqual(labels, ['1m', '6m', '10m', '4d']);
});

test('review cards are due by study day, learning cards by the minute', () => {
  const laterToday = { state: 'review', interval: 3, due: NOW + 6 * HOUR };
  const tomorrow = { state: 'review', interval: 3, due: NOW + DAY };
  const learning = { state: 'learning', due: NOW + 5 * MINUTE };
  assert.equal(isDue(laterToday, NOW), true);
  assert.equal(isDue(tomorrow, NOW), false);
  assert.equal(isDue(learning, NOW), false);
  assert.equal(isDue(learning, NOW, 10 * MINUTE), true);
  assert.equal(isDue(newCard(NOW), NOW), false);
});

test('status labels', () => {
  assert.equal(statusOf(newCard()), 'new');
  assert.equal(statusOf({ state: 'relearning', interval: 1 }), 'learning');
  assert.equal(statusOf({ state: 'review', interval: 5 }), 'review');
  assert.equal(statusOf({ state: 'review', interval: 21 }), 'known');
});

function word(id, card, created = NOW) {
  return { id, created, card };
}

test('dueCounts applies the daily new-card limit', () => {
  const words = [];
  for (let i = 0; i < 40; i++) words.push(word(`n${i}`, newCard(NOW)));
  words.push(word('r1', { state: 'review', interval: 2, due: NOW - DAY }));
  words.push(word('r2', { state: 'review', interval: 2, due: NOW + 2 * DAY }));
  words.push(word('l1', { state: 'learning', step: 0, due: NOW + 2 * MINUTE }));
  const counts = dueCounts(words, { ...DEFAULT_REVIEW, newPerDay: 15 }, NOW, 10);
  assert.deepEqual(counts, { learning: 1, review: 1, fresh: 5, total: 7 });
});

test('a session re-shows a missed card and can undo', () => {
  const words = [
    word('a', newCard(NOW), NOW - 3),
    word('b', newCard(NOW), NOW - 2),
    word('r', { state: 'review', interval: 3, ease: 2.5, due: NOW - DAY, reps: 3, lapses: 0, last: null })
  ];
  const s = new Session(words, { ...DEFAULT_REVIEW, newPerDay: 2 }, NOW, 0, noFuzz);
  assert.deepEqual(s.counts(), { fresh: 2, learning: 0, review: 1 });

  const first = s.next(NOW);
  assert.ok(first);
  const shown = words.find((w) => w.id === first.id);
  const missed = schedule(shown.card, 0, DEFAULT_REVIEW, NOW, noFuzz);
  s.answer(first.id, first.kind, missed);
  assert.equal(s.counts().learning, 1);

  // Work through the rest; the missed card must come back within the session.
  const seen = [first.id];
  let t = NOW;
  for (let guard = 0; guard < 10; guard++) {
    const nxt = s.next(t);
    if (!nxt) break;
    seen.push(nxt.id);
    const w = words.find((x) => x.id === nxt.id);
    const card = schedule(nxt.id === first.id ? missed : w.card, 2, DEFAULT_REVIEW, t, noFuzz);
    s.answer(nxt.id, nxt.kind, card.state === 'review' ? card : { ...card, state: 'review' });
    t += MINUTE;
  }
  assert.equal(seen.filter((id) => id === first.id).length, 2);
  assert.equal(new Set(seen).size, 3);

  assert.ok(s.canUndo());
  const before = s.answered;
  s.undo();
  assert.equal(s.answered, before - 1);
});

test('a session ends when only far-off learning cards remain', () => {
  const words = [word('l', { state: 'learning', step: 1, due: NOW + 15 * MINUTE })];
  const s = new Session(words, DEFAULT_REVIEW, NOW, 0, noFuzz);
  assert.equal(s.next(NOW)?.id, 'l');
  s.answer('l', 'learning', { state: 'learning', step: 1, due: NOW + 60 * MINUTE });
  assert.equal(s.next(NOW), null);
  assert.equal(s.nextWaitingDue(), NOW + 60 * MINUTE);
});
