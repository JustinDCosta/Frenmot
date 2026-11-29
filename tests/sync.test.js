import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, normalizeWord, migrate } from '../public/js/lib/migrate.js';
import {
  touch, bury, wordDoc, applyRemoteWords, markPushed, localMeta, mergeMeta, applyMeta,
  adoptLocal, switchAccount, syncAfterRestore, stable, beats
} from '../public/js/lib/syncmerge.js';
import { newCard } from '../public/js/lib/srs.js';

const NOW = 1796000000000;

function word(id, source, extra = {}) {
  return normalizeWord({ id, source, target: source + '-en', created: NOW, updated: NOW, m: NOW, ...extra }, NOW);
}

function stateWith(words = []) {
  const s = defaultState(NOW);
  s.words = words;
  return s;
}

// A second device: a copy of the account's documents to apply.
function docsFrom(state, ids = null) {
  const list = ids || [...state.words.map((w) => w.id), ...Object.keys(state.sync.tomb)];
  return list.map((id) => ({ id, ...wordDoc(state, id) }));
}

test('a word missing here is added, an unchanged one is replaced by the account copy', () => {
  const s = stateWith([word('a', 'chat')]);
  const remote = stateWith([word('a', 'chat', { target: 'cat', m: NOW + 10 }), word('b', 'chien')]);
  assert.equal(applyRemoteWords(s, docsFrom(remote), NOW), true);
  assert.deepEqual(s.words.map((w) => w.id).sort(), ['a', 'b']);
  assert.equal(s.words.find((w) => w.id === 'a').target, 'cat');
  assert.deepEqual(s.sync.dirty, {});
});

test('applying the same documents twice changes nothing the second time', () => {
  const s = stateWith([]);
  const remote = stateWith([word('a', 'chat'), word('b', 'chien')]);
  applyRemoteWords(s, docsFrom(remote), NOW);
  const before = stable(s.words);
  assert.equal(applyRemoteWords(s, docsFrom(remote), NOW), false);
  assert.equal(stable(s.words), before);
});

test('an unsent local edit survives an older account copy and loses to a newer one', () => {
  const s = stateWith([word('a', 'chat')]);
  touch(s, s.words[0], NOW + 100);
  s.words[0].notes = 'mine';
  const older = stateWith([word('a', 'chat', { notes: 'theirs', m: NOW + 50 })]);
  applyRemoteWords(s, docsFrom(older), NOW + 200);
  assert.equal(s.words[0].notes, 'mine');
  assert.equal(s.sync.dirty.a, 1, 'still waiting to be sent');

  const newer = stateWith([word('a', 'chat', { notes: 'theirs', m: NOW + 500 })]);
  applyRemoteWords(s, docsFrom(newer), NOW + 600);
  assert.equal(s.words[0].notes, 'theirs');
  assert.equal(s.sync.dirty.a, undefined);
});

test('deletions travel both ways and a newer edit beats an older deletion', () => {
  const s = stateWith([word('a', 'chat'), word('b', 'chien')]);
  const remote = stateWith([word('b', 'chien')]);
  bury(remote, 'a', NOW + 10);
  applyRemoteWords(s, docsFrom(remote), NOW + 20);
  assert.deepEqual(s.words.map((w) => w.id), ['b']);

  // Deleted here, edited later on another device: the edit wins.
  const t = stateWith([word('c', 'cheval')]);
  t.words = [];
  bury(t, 'c', NOW + 10);
  const edited = stateWith([word('c', 'cheval', { notes: 'kept', m: NOW + 30 })]);
  applyRemoteWords(t, docsFrom(edited), NOW + 40);
  assert.equal(t.words[0].notes, 'kept');
  assert.equal(t.sync.tomb.c, undefined);

  // Deleted here after the other device's edit: the deletion stays and is sent.
  const u = stateWith([]);
  bury(u, 'c', NOW + 50);
  applyRemoteWords(u, docsFrom(edited), NOW + 60);
  assert.equal(u.words.length, 0);
  assert.deepEqual(wordDoc(u, 'c'), { m: NOW + 50, del: true });
});

test('the same word added on two devices is kept once, with the most progress', () => {
  const studied = { ...newCard(NOW), state: 'review', reps: 4, interval: 6 };
  const here = stateWith([word('local-1', 'maison'), word('local-2', 'chat', { card: studied })]);
  adoptLocal(here, { uid: 'u1', email: 'x@example.com' });
  const there = stateWith([word('remote-1', 'maison', { card: studied }), word('remote-2', 'chat')]);

  applyRemoteWords(here, docsFrom(there), NOW + 10);
  const ids = here.words.map((w) => w.id).sort();
  assert.deepEqual(ids, ['local-2', 'remote-1']);
  // The losers are deleted from the account on the next push.
  assert.equal(wordDoc(here, 'local-1').del, true);
  assert.equal(wordDoc(here, 'remote-2').del, true);
  assert.equal(here.sync.dirty['remote-2'], 1);

  // The other device reaches the same result from its side.
  const back = docsFrom(here, ['local-2', 'local-1', 'remote-2']);
  applyRemoteWords(there, back, NOW + 20);
  assert.deepEqual(there.words.map((w) => w.id).sort(), ['local-2', 'remote-1']);
});

test('beats is antisymmetric so both devices agree', () => {
  const a = word('a', 'x');
  const b = word('b', 'x');
  assert.ok(beats(a, b) > 0 !== beats(b, a) > 0);
});

test('markPushed clears only what did not change while sending', () => {
  const s = stateWith([word('a', 'chat'), word('b', 'chien')]);
  touch(s, s.words[0], NOW + 1);
  touch(s, s.words[1], NOW + 1);
  bury(s, 'gone', NOW + 1);
  const sent = ['a', 'b', 'gone'].map((id) => [id, wordDoc(s, id).m]);
  touch(s, s.words[1], NOW + 2); // edited during the request
  markPushed(s, sent);
  assert.deepEqual(Object.keys(s.sync.dirty), ['b']);
  assert.deepEqual(s.sync.tomb, {});
});

test('touch keeps stamps increasing even when the clock is behind', () => {
  const s = stateWith([word('a', 'chat', { m: NOW + 100000 })]);
  touch(s, s.words[0], NOW);
  assert.equal(s.words[0].m, NOW + 100001);
});

test('the word stamp survives a reload', () => {
  const s = stateWith([word('a', 'chat', { m: NOW + 42 })]);
  bury(s, 'z', NOW);
  const again = migrate(JSON.parse(JSON.stringify(s)), { now: NOW + 5 }).state;
  assert.equal(again.words[0].m, NOW + 42);
  assert.deepEqual(again.sync.tomb, { z: NOW });
  assert.deepEqual(again.sync.dirty, { z: 1 });
});

test('the account link and dates with no default survive a reload', () => {
  const s = stateWith([word('a', 'chat')]);
  adoptLocal(s, { uid: 'u1', email: 'x@example.com' });
  s.sync.lastSync = NOW + 1;
  s.sync.cursor = NOW + 2;
  s.meta.lastBackupAt = NOW + 3;
  const again = migrate(JSON.parse(JSON.stringify(s)), { now: NOW + 5 }).state;
  assert.equal(again.sync.uid, 'u1');
  assert.equal(again.sync.email, 'x@example.com');
  assert.equal(again.sync.lastSync, NOW + 1);
  assert.equal(again.sync.cursor, NOW + 2);
  assert.equal(again.meta.lastBackupAt, NOW + 3);
});

test('settings follow the newest stamp, the day log takes the larger counts', () => {
  const here = stateWith();
  here.settings.review.newPerDay = 5;
  here.sync.settingsM = NOW + 10;
  here.log.days['2026-11-20'] = { r: 10, c: 8, n: 2, p: 0, a: 1 };
  here.stats.lifetimeReviews = 50;

  const there = stateWith();
  there.settings.review.newPerDay = 30;
  there.profile.level = 'B2';
  there.sync.settingsM = NOW + 20;
  there.log.days['2026-11-20'] = { r: 4, c: 4, n: 5, p: 3, a: 0 };
  there.log.days['2026-11-21'] = { r: 7, c: 6, n: 1, p: 0, a: 0 };
  there.stats.lifetimeReviews = 40;
  there.meta.starterAdded = true;

  const merged = mergeMeta(localMeta(here), JSON.parse(JSON.stringify(localMeta(there))));
  assert.equal(merged.settings.review.newPerDay, 30);
  assert.equal(merged.profile.level, 'B2');
  assert.deepEqual(merged.log.days['2026-11-20'], { r: 10, c: 8, n: 5, p: 3, a: 1 });
  assert.equal(merged.log.days['2026-11-21'].r, 7);
  assert.equal(merged.stats.lifetimeReviews, 50);
  assert.equal(merged.starterAdded, true);

  assert.equal(applyMeta(here, merged), true);
  assert.equal(here.settings.review.newPerDay, 30);
  assert.equal(here.sync.settingsM, NOW + 20);
  assert.equal(applyMeta(here, merged), false, 'applying again changes nothing');
  assert.equal(stable(mergeMeta(localMeta(here), merged)), stable(merged), 'merging again changes nothing');
});

test('older remote settings do not overwrite newer local ones', () => {
  const here = stateWith();
  here.settings.theme = 'dark';
  here.sync.settingsM = NOW + 50;
  const there = stateWith();
  there.sync.settingsM = NOW + 10;
  const merged = mergeMeta(localMeta(here), localMeta(there));
  assert.equal(merged.settings.theme, 'dark');
  assert.equal(mergeMeta(localMeta(here), null).settings.theme, 'dark', 'no account document yet');
});

test('API keys, chat and texts never leave the device', () => {
  const s = stateWith([word('a', 'chat')]);
  s.settings.ai = { provider: 'openai', providers: { openai: { keyEnc: 'secret' } } };
  s.chat.messages = [{ role: 'user', content: 'private' }];
  s.docs = [{ id: 'd', title: 'Doc' }];
  const sent = JSON.stringify([localMeta(s), wordDoc(s, 'a')]);
  assert.equal(sent.includes('secret'), false);
  assert.equal(sent.includes('private'), false);
  assert.equal(sent.includes('Doc'), false);
});

test('signing in for the first time sends every local word', () => {
  const s = stateWith([word('a', 'chat'), word('b', 'chien')]);
  adoptLocal(s, { uid: 'u1', email: 'x@example.com' });
  assert.deepEqual(Object.keys(s.sync.dirty).sort(), ['a', 'b']);
  assert.equal(s.sync.uid, 'u1');
});

test('switching accounts drops the previous account’s words but keeps local settings', () => {
  const s = stateWith([word('a', 'chat')]);
  s.settings.ai.provider = 'openai';
  adoptLocal(s, { uid: 'u1', email: 'one@example.com' });
  switchAccount(s, { uid: 'u2', email: 'two@example.com' });
  assert.equal(s.words.length, 0);
  assert.equal(s.sync.uid, 'u2');
  assert.deepEqual(s.sync.dirty, {});
  assert.equal(s.settings.ai.provider, 'openai');
});

test('restoring a backup deletes missing words from the account and resends the rest', () => {
  const prev = { ...defaultState(NOW).sync, uid: 'u1', cursor: 99 };
  const prevWords = [word('a', 'chat'), word('b', 'chien')];
  const nextWords = [word('b', 'chien'), word('c', 'cheval')];
  const sync = syncAfterRestore(prev, prevWords, nextWords, NOW + 5);
  assert.equal(sync.uid, 'u1');
  assert.equal(sync.cursor, 99);
  assert.deepEqual(Object.keys(sync.dirty).sort(), ['a', 'b', 'c']);
  assert.deepEqual(Object.keys(sync.tomb), ['a']);
  assert.ok(nextWords.every((w) => w.m === NOW + 5));
});
