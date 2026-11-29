import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streak, longestStreak, heatmap, forecast, collection, retention, nextDue } from '../public/js/lib/stats.js';
import { addDays, dayKey, DAY, MINUTE } from '../public/js/lib/util.js';
import { newCard } from '../public/js/lib/srs.js';

const TODAY = '2026-11-18';
const NOW = new Date(2026, 10, 18, 12).getTime();

function stateWith(days) {
  return { log: { days } };
}

test('streak counts consecutive study days ending today', () => {
  const s = stateWith({
    [TODAY]: { r: 5 },
    [addDays(TODAY, -1)]: { p: 3 },
    [addDays(TODAY, -2)]: { r: 1 },
    [addDays(TODAY, -4)]: { r: 9 }
  });
  assert.deepEqual(streak(s, TODAY), { current: 3, studiedToday: true });
});

test('a streak survives until the end of a day without study', () => {
  const s = stateWith({ [addDays(TODAY, -1)]: { r: 2 }, [addDays(TODAY, -2)]: { r: 2 } });
  assert.deepEqual(streak(s, TODAY), { current: 2, studiedToday: false });
  const broken = stateWith({ [addDays(TODAY, -2)]: { r: 2 } });
  assert.equal(streak(broken, TODAY).current, 0);
});

test('days imported from the old app count without numbers', () => {
  const s = stateWith({ [TODAY]: { r: 0, legacy: 1 }, [addDays(TODAY, -1)]: { legacy: 1 } });
  assert.equal(streak(s, TODAY).current, 2);
  assert.equal(longestStreak(s), 2);
});

test('heatmap ends with the current week', () => {
  const s = stateWith({ [TODAY]: { r: 10 }, [addDays(TODAY, -3)]: { r: 5 } });
  const { cells } = heatmap(s, TODAY, 18);
  assert.equal(cells.length, 18 * 7);
  const today = cells.find((c) => c.key === TODAY);
  assert.equal(today.level, 4);
  assert.equal(cells.find((c) => c.key === addDays(TODAY, -3)).level, 2);
  assert.ok(cells.filter((c) => c.future).every((c) => c.key > TODAY));
  assert.equal(new Date(cells[0].key + 'T12:00').getDay(), 1, 'columns start on Monday');
});

test('forecast puts overdue cards on day zero', () => {
  const words = [
    { card: { state: 'review', due: NOW - 3 * DAY } },
    { card: { state: 'learning', due: NOW + 5 * MINUTE } },
    { card: { state: 'review', due: NOW + 2 * DAY } },
    { card: { state: 'review', due: NOW + 30 * DAY } },
    { card: newCard(NOW) }
  ];
  const f = forecast(words, NOW, 7);
  assert.equal(f.length, 7);
  assert.equal(f[0].key, dayKey(NOW));
  assert.deepEqual(f.map((d) => d.count), [2, 0, 1, 0, 0, 0, 0]);
});

test('collection and retention', () => {
  const words = [
    { card: newCard(NOW) },
    { card: { state: 'learning' } },
    { card: { state: 'review', interval: 4 } },
    { card: { state: 'review', interval: 60 } }
  ];
  assert.deepEqual(collection(words), { total: 4, new: 1, learning: 1, review: 1, known: 1 });
  const s = stateWith({ [TODAY]: { r: 10, c: 8 }, [addDays(TODAY, -40)]: { r: 100, c: 0 } });
  assert.deepEqual(retention(s, TODAY, 30), { reviews: 10, correct: 8, pct: 80 });
  assert.equal(retention(stateWith({}), TODAY).pct, null);
});

test('nextDue skips cards already due', () => {
  const words = [
    { card: { state: 'review', due: NOW - DAY } },
    { card: { state: 'review', due: NOW + 3 * DAY } },
    { card: { state: 'learning', due: NOW + 30 * MINUTE } }
  ];
  assert.equal(nextDue(words, NOW), NOW + 30 * MINUTE);
});
