import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { migrate, detect, pickFresher, normalizeWord, VERSION } from '../public/js/lib/migrate.js';
import { deobfuscate } from '../public/js/lib/util.js';

// State captured from the previous version of the app (see fixture name).
const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/v2-state.json', import.meta.url), 'utf8'));
const NOW = 1796000000000;
const byText = (state, text) => state.words.find((w) => w.source === text);

test('detects every shape the app can be given', () => {
  assert.equal(detect(fixture()), 'legacy');
  assert.equal(detect(migrate(fixture(), { now: NOW }).state), 'v3');
  assert.equal(detect([{ source: 'chat', target: 'cat' }]), 'words');
  assert.equal(detect({ hello: 'world' }), null);
  assert.equal(detect([1, 2, 3]), null);
  assert.equal(detect(null), null);
});

test('migration keeps every word and its progress', () => {
  const { state, fromVersion } = migrate(fixture(), { now: NOW });
  assert.equal(state.version, VERSION);
  assert.equal(fromVersion, 2);
  assert.equal(state.words.length, 6);

  assert.equal(byText(state, 'bonjour').card.state, 'new');
  assert.equal(byText(state, 'gato').card.state, 'new');
  const aller = byText(state, 'aller').card;
  assert.equal(aller.state, 'learning');
  assert.equal(aller.lapses, 1);
  const maison = byText(state, 'maison').card;
  assert.equal(maison.state, 'review');
  assert.equal(maison.interval, 3);
  assert.equal(maison.due, 1796174768101);
  const flaner = byText(state, 'flâner').card;
  assert.equal(flaner.state, 'review');
  assert.equal(flaner.interval, 30);
  assert.equal(flaner.ease, 2.7);
  assert.equal(byText(state, 'peut-être').card.interval, 1);
});

test('migration maps fields and keeps a non-French deck readable', () => {
  const { state } = migrate(fixture(), { now: NOW });
  const maison = byText(state, 'maison');
  assert.equal(maison.gender, 'f');
  assert.equal(maison.pos, 'noun');
  assert.equal(maison.example, 'La maison est grande.');
  assert.equal(byText(state, 'gato').gender, 'm');
  assert.equal(byText(state, 'flâner').notes, 'Se promener sans but');
  assert.equal(byText(state, 'aller').notes, 'je vais, tu vas, il va');
  assert.equal(byText(state, 'bonjour').notes, 'Greeting used during the day');
  assert.equal(byText(state, 'flâner').origin, 'tutor');
  assert.equal(byText(state, 'peut-être').origin, 'reader');
  assert.deepEqual(byText(state, 'peut-être').tags, ['pdf', 'adverbs']);
  // The fixture user studied Spanish: their words keep that language for speech.
  assert.ok(state.words.every((w) => w.lang === 'es'));
  assert.ok(state.meta.notices.some((n) => n.id === 'lang'));
});

test('migration keeps API keys decodable and drops providers that cannot work', () => {
  const { state } = migrate(fixture(), { now: NOW });
  const ai = state.settings.ai;
  assert.equal(ai.provider, 'openai');
  assert.equal(deobfuscate(ai.providers.openai.keyEnc), 'sk-test-fixture-0000000000000000');
  assert.equal(ai.providers.openai.model, '', 'an untouched old default model moves to the new default');
  assert.equal(ai.providers.nvidia, undefined);
  assert.ok(state.meta.notices.some((n) => n.id === 'nvidia-removed'));
  assert.ok(state.meta.notices.some((n) => n.id === 'proxy-removed'));
});

test('migration moves PDFs out of the state and keeps chat, activity and settings', () => {
  const { state, docs } = migrate(fixture(), { now: NOW });
  assert.equal(state.docs.length, 1, 'a saved summary identical to the document summary is not duplicated');
  assert.equal(state.docs[0].title, 'cours-de-francais.pdf');
  assert.equal(state.docs[0].summary, '• Le passé composé exprime une action terminée.');
  assert.equal(docs.length, 1);
  assert.ok(docs[0].text.startsWith('Le passé composé'));
  assert.equal(JSON.stringify(state).includes('Hier, nous sommes allés'), false);
  assert.equal(state.chat.messages.length, 2);
  assert.deepEqual(state.log.days['2026-11-29'], { r: 3, c: 2, n: 0, p: 0, a: 6 });
  assert.equal(state.stats.lifetimeReviews, 3);
  assert.equal(state.settings.theme, 'dark');
  assert.equal(state.settings.review.newPerDay, 12);
  assert.equal(state.profile.name, 'Camille Martin');
});

test('saved summaries that differ from their document become a text', () => {
  const old = fixture();
  old.savedSummaries.push({ id: 'x', docId: 'gone', docName: 'Old notes', content: 'Une note importante.', savedAt: 1 });
  const { state, docs } = migrate(old, { now: NOW });
  const extra = state.docs.find((d) => d.title === 'Saved summaries');
  assert.ok(extra);
  assert.ok(docs.find((d) => d.id === extra.id).text.includes('Une note importante.'));
});

test('active days without counts still count toward the streak', () => {
  const old = fixture();
  old.review.activeDays.push('2026-11-20');
  const { state } = migrate(old, { now: NOW });
  assert.equal(state.log.days['2026-11-20'].legacy, 1);
});

test('migrating twice changes nothing', () => {
  const once = migrate(fixture(), { now: NOW }).state;
  const twice = migrate(JSON.parse(JSON.stringify(once)), { now: NOW + 5000 }).state;
  assert.deepEqual(twice.words, once.words);
  assert.deepEqual(twice.settings, once.settings);
  assert.deepEqual(twice.log, once.log);
});

test('the fresher copy wins when localStorage and IndexedDB disagree', () => {
  const idb = fixture();
  const staleLs = fixture();
  staleLs.vocab = staleLs.vocab.slice(1);
  for (const w of staleLs.vocab) { w.updatedAt -= 100000; w.createdAt -= 100000; if (w.srs.lastReviewedAt) w.srs.lastReviewedAt -= 100000; }
  staleLs.chat.messages = [];
  staleLs.pdfs = [];
  staleLs.savedSummaries = [];
  assert.equal(pickFresher(idb, staleLs), idb);
  assert.equal(pickFresher(staleLs, idb), idb);

  // The other way round: localStorage saw one more review before the tab closed.
  const newerLs = fixture();
  newerLs.vocab[0].srs.lastReviewedAt = 1797000000000;
  assert.equal(pickFresher(fixture(), newerLs), newerLs);
  assert.equal(pickFresher(null, newerLs), newerLs);
  assert.equal(pickFresher(null, null), null);
});

test('invalid words are dropped and duplicate ids are replaced', () => {
  const old = fixture();
  old.vocab.push({ source: '   ' }, null, 'text', { ...old.vocab[0] });
  const { state } = migrate(old, { now: NOW });
  assert.equal(state.words.length, 7);
  assert.equal(new Set(state.words.map((w) => w.id)).size, 7);
});

test('normalizeWord cleans user input', () => {
  const w = normalizeWord({ source: '  la maison ', gender: 'féminin', pos: 'Nom', tags: '#home, Home, maison' }, NOW);
  assert.equal(w.source, 'la maison');
  assert.equal(w.gender, 'f');
  assert.equal(w.pos, 'noun');
  assert.deepEqual(w.tags, ['home', 'maison']);
  assert.equal(w.card.state, 'new');
  assert.equal(normalizeWord({ source: '' }), null);
});
