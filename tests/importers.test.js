import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWordList, parseCsv, toCsv, impliedGender } from '../public/js/lib/importers.js';
import { newCard } from '../public/js/lib/srs.js';

const pairs = (r) => r.words.map((w) => [w.source, w.target]);

test('simple lines with different separators', () => {
  const r = parseWordList('maison = house\nmanger | to eat | verb\nchat - cat\npeut-être — maybe\nbonjour');
  assert.equal(r.format, 'lines');
  assert.deepEqual(pairs(r), [['maison', 'house'], ['manger', 'to eat'], ['chat', 'cat'], ['peut-être', 'maybe'], ['bonjour', '']]);
  assert.equal(r.words[1].notes, 'verb');
});

test('hyphenated words are never split', () => {
  const r = parseWordList("c'est-à-dire = that is to say\npeut-être\nrendez-vous - meeting");
  assert.deepEqual(pairs(r), [["c'est-à-dire", 'that is to say'], ['peut-être', ''], ['rendez-vous', 'meeting']]);
});

test('only the first comma splits a line', () => {
  const r = parseWordList('aller, to go, to leave');
  assert.deepEqual(pairs(r), [['aller', 'to go, to leave']]);
});

test('CSV with a header maps columns by name', () => {
  const csv = 'Translation,French,Tags,Gender\n"house, home",maison,"home;basics",f\ncat,chat,,m\n';
  const r = parseWordList(csv);
  assert.equal(r.format, 'csv');
  assert.deepEqual(pairs(r), [['maison', 'house, home'], ['chat', 'cat']]);
  assert.deepEqual(r.words[0].tags, ['home', 'basics']);
  assert.equal(r.words[0].gender, 'f');
});

test('Anki plain-text export with settings lines and HTML', () => {
  const anki = '#separator:tab\n#html:true\nla maison\thouse<br>home\t\n<b>courir</b>\tto run\textra note\n';
  const r = parseWordList(anki);
  assert.equal(r.format, 'tsv');
  assert.deepEqual(pairs(r), [['la maison', 'house home'], ['courir', 'to run']]);
  assert.equal(r.words[0].gender, 'f');
  assert.equal(r.words[0].pos, 'noun');
  assert.equal(r.words[1].notes, 'extra note');
});

test('JSON from Frenmot exports, the old app and plain arrays', () => {
  const card = { ...newCard(1), state: 'review', interval: 5, due: 2 };
  const v3 = parseWordList(JSON.stringify([{ source: 'chat', target: 'cat', card }]));
  assert.equal(v3.format, 'json');
  assert.equal(v3.words[0].card.interval, 5);
  const old = parseWordList(JSON.stringify([{ source: 'aller', target: 'to go', definition: 'move', conjugation: 'je vais' }]));
  assert.equal(old.words[0].notes, 'move\nje vais');
  const backup = parseWordList(JSON.stringify({ app: 'frenmot', state: { words: [{ source: 'eau', target: 'water' }] } }));
  assert.deepEqual(pairs(backup), [['eau', 'water']]);
  const loose = parseWordList(JSON.stringify([{ word: 'pain', translation: 'bread' }]));
  assert.deepEqual(pairs(loose), [['pain', 'bread']]);
});

test('exports from the first version keep their review progress', () => {
  const old = [{ source: 'maison', target: 'house', srs: { ease: 2.5, interval: 6, repetitions: 3, dueAt: 1800000000000, lastReviewedAt: 1790000000000, correct: 3, incorrect: 1, status: 'review' } }];
  const r = parseWordList(JSON.stringify(old));
  assert.equal(r.words[0].card.state, 'review');
  assert.equal(r.words[0].card.interval, 6);
  assert.equal(r.words[0].card.due, 1800000000000);
});

test('broken JSON falls back to text parsing instead of failing', () => {
  const r = parseWordList('[maison = house');
  assert.equal(r.format, 'lines');
  assert.equal(r.words[0].source, '[maison');
});

test('CSV parser handles quotes, escaped quotes and CRLF', () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n1,2,3\r\n'), [['a', 'b, c', 'd "e"'], ['1', '2', '3']]);
});

test('implied gender from articles', () => {
  assert.equal(impliedGender('la maison'), 'f');
  assert.equal(impliedGender('un livre'), 'm');
  assert.equal(impliedGender("l'eau"), '');
  assert.equal(impliedGender('lever'), '');
});

test('CSV export round-trips through the importer', () => {
  const words = [
    { source: 'maison', target: 'house, home', gender: 'f', pos: 'noun', example: 'Une "belle" maison.', notes: '', tags: ['home'], card: newCard(1) },
    { source: 'aller', target: 'to go', gender: '', pos: 'verb', example: '', notes: 'irregular\nvery common', tags: [], card: { state: 'review', interval: 3, due: Date.UTC(2026, 10, 20) } }
  ];
  const csv = toCsv(words);
  assert.ok(csv.startsWith('word,translation,gender,part_of_speech'));
  assert.ok(csv.includes('2026-11-20'));
  const back = parseWordList(csv);
  assert.deepEqual(pairs(back), [['maison', 'house, home'], ['aller', 'to go']]);
  assert.equal(back.words[0].example, 'Une "belle" maison.');
  assert.equal(back.words[1].notes, 'irregular\nvery common');
});
