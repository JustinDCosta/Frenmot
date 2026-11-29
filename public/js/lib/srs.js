// Spaced repetition scheduler (SM-2 family, close to Anki's defaults).
// Pure functions plus a small Session class; no storage or DOM access.
//
// Card states:
//   new         never answered
//   learning    answered, still on the short learning steps (minutes)
//   review      graduated; scheduled in whole days
//   relearning  a review card that was forgotten and is on relearning steps
//
// Grades: 0 Again, 1 Hard, 2 Good, 3 Easy.

import { MINUTE, DAY, dayKey, daysBetween, clamp } from './util.js';

export const GRADES = ['Again', 'Hard', 'Good', 'Easy'];
export const MIN_EASE = 1.3;
export const LEARN_AHEAD = 20 * MINUTE;
export const KNOWN_INTERVAL = 21;

export const DEFAULT_REVIEW = Object.freeze({
  newPerDay: 15,
  maxReviews: 200,
  learningSteps: [1, 10],
  relearningSteps: [10],
  graduatingInterval: 1,
  easyInterval: 4,
  startingEase: 2.5,
  easyBonus: 1.3,
  hardFactor: 1.2,
  maxInterval: 3650,
  direction: 'fr-en',
  typeAnswer: false,
  autoplay: false
});

export function newCard(now = Date.now()) {
  return { state: 'new', step: 0, ease: DEFAULT_REVIEW.startingEase, interval: 0, due: now, reps: 0, lapses: 0, last: null };
}

/** Display status: new, learning, review (young) or known (interval >= 21 days). */
export function statusOf(card) {
  if (!card || card.state === 'new') return 'new';
  if (card.state === 'learning' || card.state === 'relearning') return 'learning';
  return card.interval >= KNOWN_INTERVAL ? 'known' : 'review';
}

/** True when a card should be shown now. New cards are never "due"; they
 *  enter sessions through the daily new-card limit instead. */
export function isDue(card, now = Date.now(), ahead = 0) {
  if (!card || card.state === 'new') return false;
  if (card.state === 'review') return dayKey(card.due) <= dayKey(now);
  return card.due <= now + ahead;
}

function stepsOf(cfg, relearn) {
  const list = (relearn ? cfg.relearningSteps : cfg.learningSteps) || [];
  const clean = list.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return clean.length ? clean : [10];
}

function settings(cfg) {
  return { ...DEFAULT_REVIEW, ...(cfg || {}) };
}

function fuzz(days, rand) {
  if (days < 3) return days;
  const spread = Math.max(1, Math.round(days * 0.05));
  return days + Math.round((rand() * 2 - 1) * spread);
}

function graduate(card, days, cfg, now) {
  card.state = 'review';
  card.step = 0;
  card.interval = clamp(Math.round(days), 1, cfg.maxInterval);
  card.due = now + card.interval * DAY;
  return card;
}

function answerLearning(card, grade, cfg, now, relearn) {
  const steps = stepsOf(cfg, relearn);
  const step = clamp(card.state === 'new' ? 0 : (card.step | 0), 0, steps.length - 1);
  const learningState = relearn ? 'relearning' : 'learning';

  if (grade === 0) {
    card.state = learningState;
    card.step = 0;
    card.due = now + steps[0] * MINUTE;
    return card;
  }
  if (grade === 1) {
    // Hard repeats the current step; on the first step it waits halfway
    // between the first two steps.
    let delay = steps[step];
    if (step === 0) delay = steps.length > 1 ? (steps[0] + steps[1]) / 2 : Math.min(steps[0] * 1.5, steps[0] + 24 * 60);
    card.state = learningState;
    card.step = step;
    card.due = now + delay * MINUTE;
    return card;
  }
  if (grade === 2) {
    if (step + 1 < steps.length) {
      card.state = learningState;
      card.step = step + 1;
      card.due = now + steps[step + 1] * MINUTE;
      return card;
    }
    return graduate(card, relearn ? Math.max(1, card.interval || 1) : cfg.graduatingInterval, cfg, now);
  }
  return graduate(card, relearn ? Math.max(1, card.interval || 1) + 1 : cfg.easyInterval, cfg, now);
}

function answerReview(card, grade, cfg, now, rand) {
  const ease = card.ease || cfg.startingEase;
  const interval = Math.max(1, card.interval || 1);
  const daysLate = Math.max(0, daysBetween(dayKey(card.due), dayKey(now)));

  if (grade === 0) {
    card.lapses = (card.lapses || 0) + 1;
    card.ease = Math.max(MIN_EASE, round2(ease - 0.2));
    card.interval = 1;
    card.state = 'relearning';
    card.step = 0;
    card.due = now + stepsOf(cfg, true)[0] * MINUTE;
    return card;
  }

  const hard = Math.max(interval + 1, Math.round(interval * cfg.hardFactor));
  const good = Math.max(hard + 1, Math.round((interval + daysLate / 2) * ease));
  const easy = Math.max(good + 1, Math.round((interval + daysLate) * ease * cfg.easyBonus));

  let next;
  if (grade === 1) {
    card.ease = Math.max(MIN_EASE, round2(ease - 0.15));
    next = hard;
  } else if (grade === 2) {
    next = good;
  } else {
    card.ease = round2(ease + 0.15);
    next = easy;
  }
  card.state = 'review';
  card.step = 0;
  card.interval = clamp(fuzz(next, rand), 1, cfg.maxInterval);
  card.due = now + card.interval * DAY;
  return card;
}

function round2(n) { return Math.round(n * 100) / 100; }

/** Return the card after answering with `grade`. Does not mutate `card`. */
export function schedule(card, grade, cfg, now = Date.now(), rand = Math.random) {
  const c = { ...(card || newCard(now)) };
  const conf = settings(cfg);
  const g = clamp(grade | 0, 0, 3);
  c.reps = (c.reps || 0) + 1;
  c.last = now;
  if (c.state === 'review') return answerReview(c, g, conf, now, rand);
  return answerLearning(c, g, conf, now, c.state === 'relearning');
}

/** Delay in ms until the card would be due again, for each grade.
 *  Used to label the grade buttons; ignores fuzz. */
export function preview(card, cfg, now = Date.now()) {
  return [0, 1, 2, 3].map((g) => schedule(card, g, cfg, now, () => 0.5).due - now);
}

/** Cards waiting right now, split the way the review screen shows them. */
export function dueCounts(words, cfg, now = Date.now(), introducedToday = 0) {
  const conf = settings(cfg);
  let learning = 0;
  let review = 0;
  let fresh = 0;
  for (const w of words) {
    const c = w.card;
    if (!c || c.state === 'new') fresh++;
    else if (c.state === 'review') { if (isDue(c, now)) review++; }
    else if (c.due <= now + LEARN_AHEAD) learning++;
  }
  const newAllowed = Math.max(0, conf.newPerDay - introducedToday);
  review = Math.min(review, conf.maxReviews);
  fresh = Math.min(fresh, newAllowed);
  return { learning, review, fresh, total: learning + review + fresh };
}

/**
 * One review session. Holds queues of word ids; the caller owns the word
 * data and tells the session about each answer.
 */
export class Session {
  constructor(words, cfg, now = Date.now(), introducedToday = 0, rand = Math.random) {
    const conf = settings(cfg);
    const learning = [];
    const review = [];
    const fresh = [];
    for (const w of words) {
      const c = w.card;
      if (!c || c.state === 'new') fresh.push(w);
      else if (c.state === 'review') { if (isDue(c, now)) review.push(w); }
      else if (c.due <= now + LEARN_AHEAD) learning.push(w);
    }
    review.sort((a, b) => a.card.due - b.card.due || rand() - 0.5);
    fresh.sort((a, b) => (a.created || 0) - (b.created || 0));
    learning.sort((a, b) => a.card.due - b.card.due);

    this.review = review.slice(0, conf.maxReviews).map((w) => w.id);
    this.fresh = fresh.slice(0, Math.max(0, conf.newPerDay - introducedToday)).map((w) => w.id);
    // Cards waiting on a learning step: { id, due }
    this.waiting = learning.map((w) => ({ id: w.id, due: w.card.due }));
    this.spacing = this.fresh.length ? Math.max(1, Math.floor(this.review.length / (this.fresh.length + 1))) : Infinity;
    this.sinceNew = 0;
    this.answered = 0;
    this.history = [];
  }

  counts() {
    return { fresh: this.fresh.length, learning: this.waiting.length, review: this.review.length };
  }

  /** Next card to show: { id, kind } or null when the session is over. */
  next(now = Date.now()) {
    this.waiting.sort((a, b) => a.due - b.due);
    if (this.waiting.length && this.waiting[0].due <= now) return { id: this.waiting[0].id, kind: 'learning' };
    const takeNew = this.fresh.length && (!this.review.length || this.sinceNew >= this.spacing);
    if (takeNew) return { id: this.fresh[0], kind: 'new' };
    if (this.review.length) return { id: this.review[0], kind: 'review' };
    if (this.waiting.length && this.waiting[0].due - now <= LEARN_AHEAD) return { id: this.waiting[0].id, kind: 'learning' };
    return null;
  }

  /** Time of the next waiting card that is outside the learn-ahead window. */
  nextWaitingDue() {
    return this.waiting.length ? Math.min(...this.waiting.map((x) => x.due)) : null;
  }

  /** Record that card `id` (shown as `kind`) was answered and is now `card`. */
  answer(id, kind, card) {
    this.history.push(this.snapshot());
    if (kind === 'new') {
      this.fresh = this.fresh.filter((x) => x !== id);
      this.sinceNew = 0;
    } else if (kind === 'review') {
      this.review = this.review.filter((x) => x !== id);
      this.sinceNew++;
    }
    this.waiting = this.waiting.filter((x) => x.id !== id);
    if (card && (card.state === 'learning' || card.state === 'relearning')) {
      this.waiting.push({ id, due: card.due });
    }
    this.answered++;
  }

  snapshot() {
    return {
      review: this.review.slice(),
      fresh: this.fresh.slice(),
      waiting: this.waiting.map((x) => ({ ...x })),
      sinceNew: this.sinceNew,
      answered: this.answered
    };
  }

  canUndo() { return this.history.length > 0; }

  undo() {
    const snap = this.history.pop();
    if (!snap) return false;
    Object.assign(this, snap);
    return true;
  }
}
