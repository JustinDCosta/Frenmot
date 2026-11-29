// Today: what is due, recent activity and the state of the collection.

import * as store from '../lib/store.js';
import { h, icon, mount, button } from '../lib/dom.js';
import { dueCounts } from '../lib/srs.js';
import { dayEntry, introducedToday, streak, retention, forecast, collection, heatmap, nextDue } from '../lib/stats.js';
import { dayKey, keyToDate, formatDue, plural, relTime } from '../lib/util.js';
import { displayWord } from '../lib/french.js';

function greeting(name) {
  const hour = new Date().getHours();
  const word = hour >= 18 || hour < 4 ? 'Bonsoir' : 'Bonjour';
  return name ? `${word}, ${name}.` : `${word}.`;
}

function dateTitle() {
  const text = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return text.replace(',', '');
}

function notices(s) {
  if (!s.meta.notices.length) return null;
  return h('div', { class: 'stack', style: { marginBottom: '28px' } },
    s.meta.notices.map((n) => h('div', { class: 'notice' },
      h('p', { class: 'grow' }, n.text),
      button('', { kind: 'ghost', size: 'sm', icon: 'close', title: 'Dismiss', onClick: () => {
        store.update((st) => { st.meta.notices = st.meta.notices.filter((x) => x.id !== n.id); }, 'meta');
      } }))));
}

function dueBlock(s, ctx) {
  const now = Date.now();
  const today = dayEntry(s, dayKey(now));
  const due = dueCounts(s.words, s.settings.review, now, introducedToday(s, dayKey(now)));
  const parts = [
    due.fresh ? plural(due.fresh, 'new card') : null,
    due.learning ? `${due.learning} learning` : null,
    due.review ? plural(due.review, 'review') : null
  ].filter(Boolean);

  if (due.total > 0) {
    return h('section', { class: 'due-block' },
      h('div', { class: 'due-number', 'aria-hidden': 'true' }, String(due.total)),
      h('div', { class: 'due-detail' },
        h('div', null, h('strong', null, plural(due.total, 'card')), ' to study today'),
        h('div', { class: 'parts small' }, parts.join(' · ')),
        ctx.has('review') ? h('div', { class: 'cluster' }, h('a', { class: 'btn btn-primary btn-lg', href: '#/review' }, icon('play'), 'Start review')) : null));
  }

  const next = nextDue(s.words, now);
  const fresh = s.words.filter((w) => w.card.state === 'new').length;
  let line = 'Nothing to review right now.';
  if (fresh && introducedToday(s, dayKey(now)) >= s.settings.review.newPerDay) line = `Done for today. You studied ${plural(today.n, 'new card')}.`;
  if (next) line += ` The next card is due ${formatDue(next, now)}.`;
  return h('section', { class: 'due-block' },
    h('div', { class: 'due-number muted', 'aria-hidden': 'true' }, '0'),
    h('div', { class: 'due-detail' },
      h('div', null, line),
      h('div', { class: 'cluster' },
        ctx.has('practice') ? h('a', { class: 'btn', href: '#/practice' }, icon('practice'), 'Practice anyway') : null,
        ctx.has('read') ? h('a', { class: 'btn', href: '#/read' }, icon('read'), 'Read something') : null)));
}

function facts(s) {
  const today = dayEntry(s, dayKey());
  const st = streak(s);
  const ret = retention(s);
  const item = (v, k) => h('div', { class: 'fact' }, h('div', { class: 'v' }, v), h('div', { class: 'k' }, k));
  return h('div', { class: 'facts' },
    item(st.current ? plural(st.current, 'day') : '0 days', st.studiedToday || !st.current ? 'Streak' : 'Streak, study today to keep it'),
    item(String((today.r || 0) + (today.p || 0)), 'Answers today'),
    item(ret.pct == null ? 'None yet' : `${ret.pct}%`, 'Remembered, last 30 days'),
    item(String(s.words.length), s.words.length === 1 ? 'Word' : 'Words'));
}

function forecastBlock(s) {
  const days = forecast(s.words, Date.now(), 7);
  const max = Math.max(1, ...days.map((d) => d.count));
  return h('div', null,
    h('div', { class: 'section-head' }, h('h2', null, 'Next 7 days'), h('span', { class: 'small muted' }, 'reviews due')),
    h('div', { class: 'forecast', role: 'img', 'aria-label': days.map((d, i) => `${i === 0 ? 'Today' : keyToDate(d.key).toLocaleDateString('en-GB', { weekday: 'long' })}: ${d.count}`).join(', ') },
      days.map((d, i) => h('div', { class: 'col' },
        h('span', { class: 'n' }, String(d.count)),
        h('span', { class: `bar${d.count ? '' : ' zero'}`, style: { height: `${Math.round((d.count / max) * 80)}px` } }),
        h('span', { class: 'd' }, i === 0 ? 'Today' : keyToDate(d.key).toLocaleDateString('en-GB', { weekday: 'short' }))))));
}

const STATUS_COLORS = { new: 'var(--blue)', learning: 'var(--amber)', review: 'color-mix(in srgb, var(--green) 55%, transparent)', known: 'var(--green)' };
const STATUS_NAMES = { new: 'New', learning: 'Learning', review: 'Reviewing', known: 'Known' };

function collectionBlock(s) {
  const c = collection(s.words);
  const keys = ['new', 'learning', 'review', 'known'];
  return h('div', null,
    h('div', { class: 'section-head' }, h('h2', null, 'Collection'), h('span', { class: 'small muted' }, plural(c.total, 'word'))),
    h('div', { class: 'split', role: 'img', 'aria-label': keys.map((k) => `${STATUS_NAMES[k]} ${c[k]}`).join(', ') },
      keys.map((k) => c[k] ? h('span', { style: { width: `${(c[k] / Math.max(1, c.total)) * 100}%`, background: STATUS_COLORS[k] } }) : null)),
    h('div', { class: 'legend' }, keys.map((k) => h('span', { class: `status status-${k}` }, `${STATUS_NAMES[k]} ${c[k]}`))),
    h('p', { class: 'small muted', style: { marginTop: '10px' } }, 'Known means the next review is at least three weeks away.'));
}

function heatBlock(s) {
  const { cells } = heatmap(s, dayKey(), 18);
  const fmt = (key) => keyToDate(key).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return h('div', null,
    h('div', { class: 'section-head' }, h('h2', null, 'Activity'), h('span', { class: 'small muted' }, 'last 18 weeks')),
    h('div', { class: 'heat-wrap' },
      h('div', { class: 'heat' }, cells.map((c) => h('span', {
        class: c.future ? 'future' : '',
        dataset: { l: String(c.level) },
        title: c.future ? '' : `${fmt(c.key)}: ${c.legacy && !c.count ? 'studied' : plural(c.count, 'answer')}`
      })))),
    h('div', { class: 'heat-legend' }, 'Less',
      [0, 1, 2, 3, 4].map((l) => h('span', { style: { background: `var(--heat-${l})` } })),
      'More'));
}

function recentBlock(s, ctx) {
  const recent = s.words.slice().sort((a, b) => b.created - a.created).slice(0, 6);
  if (!recent.length) return null;
  return h('div', null,
    h('div', { class: 'section-head' }, h('h2', null, 'Recently added'),
      ctx.has('words') ? h('a', { class: 'small', href: '#/words' }, 'All words') : null),
    h('ul', { class: 'stack', style: { listStyle: 'none', margin: 0, padding: 0, gap: '8px' } },
      recent.map((w) => h('li', { class: 'spread' },
        h('span', null, h('span', { class: 'fr' }, displayWord(w)), w.target ? h('span', { class: 'muted', style: { marginLeft: '10px' } }, w.target) : null),
        h('span', { class: 'tiny muted' }, relTime(w.created))))));
}

function readingBlock(s, ctx) {
  if (!ctx.has('read') || !s.docs.length) return null;
  const doc = s.docs.slice().sort((a, b) => (b.opened || b.added) - (a.opened || a.added))[0];
  return h('div', null,
    h('div', { class: 'section-head' }, h('h2', null, 'Continue reading')),
    h('a', { class: 'btn', href: `#/read?doc=${encodeURIComponent(doc.id)}` }, icon('read'), doc.title));
}

function firstRun(ctx) {
  return h('section', { class: 'stack-lg', style: { padding: '8px 0 12px' } },
    h('div', { class: 'stack', style: { maxWidth: '60ch' } },
      h('p', null, 'Frenmot schedules the French words you add so you review each one just before you would forget it. Everything stays in this browser; nothing is sent anywhere unless you connect an assistant provider in Settings.'),
      h('p', { class: 'muted' }, 'Add words as you meet them, paste an article into the reader, or start with the most common words.')),
    h('div', { class: 'cluster' },
      ctx.has('starter') ? h('a', { class: 'btn btn-primary btn-lg', href: '#/words?starter=1' }, 'Start with the 300 most common words') : null,
      ctx.has('words') ? h('a', { class: 'btn btn-lg', href: '#/words?add=1' }, icon('plus'), 'Add a word') : null,
      ctx.has('words') ? h('a', { class: 'btn btn-lg', href: '#/words?import=1' }, icon('upload'), 'Import a list') : null,
      ctx.has('read') ? h('a', { class: 'btn btn-lg', href: '#/read?new=1' }, icon('read'), 'Read a text') : null));
}

export function render(root, _params, ctx) {
  const draw = () => {
    const s = store.get();
    const page = h('div', { class: 'page' },
      notices(s),
      h('header', { class: 'page-head' },
        h('div', null, h('h1', null, dateTitle()), h('p', null, greeting(s.profile.name)))));
    if (!s.words.length) {
      page.append(firstRun(ctx));
    } else {
      page.append(
        dueBlock(s, ctx),
        h('div', { class: 'stack-lg' },
          h('div', { class: 'section' }, facts(s)),
          h('div', { class: 'section cols' }, forecastBlock(s), collectionBlock(s)),
          h('div', { class: 'section' }, heatBlock(s)),
          h('div', { class: 'section cols' }, recentBlock(s, ctx), readingBlock(s, ctx))));
    }
    mount(root, page);
  };
  draw();
  const offs = [store.on('*', draw)];
  const timer = setInterval(draw, 60_000);
  return () => { offs.forEach((off) => off()); clearInterval(timer); };
}
