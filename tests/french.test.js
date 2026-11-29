import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, article, lookupKey, checkAnswer, tokenize, paragraphs, sentenceAt, displayWord, alternatives, findInSentence } from '../public/js/lib/french.js';

test('fold removes accents and unifies apostrophes', () => {
  assert.equal(fold('Être'), 'etre');
  assert.equal(fold('œuvre'), 'oeuvre');
  assert.equal(fold('L’été'), "l'ete");
});

test('articles follow elision and aspirated h', () => {
  assert.equal(article('homme', 'm'), "l'");
  assert.equal(article('hôtel', 'm'), "l'");
  assert.equal(article('héros', 'm'), 'le ');
  assert.equal(article('hibou', 'm'), 'le ');
  assert.equal(article('eau', 'f'), "l'");
  assert.equal(article('table', 'f'), 'la ');
  assert.equal(article('livre', 'm', { definite: false }), 'un ');
  assert.equal(article('livre', ''), '');
  assert.equal(displayWord({ source: 'maison', gender: 'f', pos: 'noun' }), 'la maison');
  assert.equal(displayWord({ source: 'la maison', gender: 'f', pos: 'noun' }), 'la maison');
  assert.equal(displayWord({ source: 'aller', pos: 'verb' }), 'aller');
});

test('lookup keys ignore articles but not words that start like them', () => {
  assert.equal(lookupKey('le chat'), 'chat');
  assert.equal(lookupKey("L’eau"), 'eau');
  assert.equal(lookupKey('lever'), 'lever');
  assert.equal(lookupKey('unité'), 'unité');
  assert.equal(lookupKey('Les gens'), 'gens');
  assert.notEqual(lookupKey('sûr'), lookupKey('sur'), 'accents distinguish words');
  assert.notEqual(lookupKey('où'), lookupKey('ou'));
  assert.equal(lookupKey('œil'), lookupKey('oeil'));
});

test('answers must match whole, not as a substring', () => {
  assert.deepEqual(checkAnswer('', 'to go').empty, true);
  assert.equal(checkAnswer('g', 'to go').ok, false);
  assert.equal(checkAnswer('o', 'to go').ok, false);
  assert.equal(checkAnswer('go', 'to go').ok, true);
  assert.equal(checkAnswer('to go', 'to go').exact, true);
  assert.equal(checkAnswer('leave', 'to go, to leave').ok, true);
  assert.equal(checkAnswer('walk', 'to go, to leave').ok, false);
});

test('optional parts and phrases with "ou" stay intact', () => {
  assert.equal(checkAnswer('go away', '(to) go away').ok, true);
  assert.equal(checkAnswer('go', '(to) go away').ok, false);
  assert.equal(checkAnswer('tôt', 'tôt ou tard', { lang: 'fr' }).ok, false);
  assert.equal(checkAnswer('tôt ou tard', 'tôt ou tard', { lang: 'fr' }).ok, true);
  assert.ok(alternatives('the cat', 'en').includes('cat'));
});

test('accents and small typos', () => {
  const lenient = checkAnswer('cafe', 'café', { lang: 'fr' });
  assert.equal(lenient.ok, true);
  assert.equal(lenient.accents, true);
  const strict = checkAnswer('cafe', 'café', { lang: 'fr', strictAccents: true });
  assert.equal(strict.ok, false);
  assert.equal(strict.accents, true);
  assert.equal(checkAnswer('chat', 'le chat', { lang: 'fr' }).ok, true);
  assert.equal(checkAnswer('le chat', 'chat', { lang: 'fr' }).ok, true);
  assert.equal(checkAnswer('maisom', 'maison', { lang: 'fr' }).typo, true);
  assert.equal(checkAnswer('chut', 'chat', { lang: 'fr' }).ok, false, 'short words get no typo allowance');
  assert.equal(checkAnswer('maisom', 'maison', { lang: 'fr', allowTypos: false }).ok, false);
  assert.equal(checkAnswer('peut etre', 'peut-être', { lang: 'fr' }).typo, true, 'a missing hyphen is one letter off');
  assert.equal(checkAnswer('peut-etre', 'peut-être', { lang: 'fr' }).accents, true);
});

test('tokenizer splits elisions and keeps fixed expressions', () => {
  const words = tokenize("L'homme qu'il a vu aujourd'hui, c'est-à-dire jusqu'à midi.").filter((t) => t.w).map((t) => t.text);
  assert.deepEqual(words, ["L'", 'homme', "qu'", 'il', 'a', 'vu', "aujourd'hui", "c'est-à-dire", "jusqu'", 'à', 'midi']);
  const joined = tokenize('Ça va ? Oui, très bien.').map((t) => t.text).join('');
  assert.equal(joined, 'Ça va ? Oui, très bien.');
  assert.deepEqual(tokenize('l’arbre').filter((t) => t.w).map((t) => t.text), ['l’', 'arbre']);
});

test('paragraphs and sentences', () => {
  assert.deepEqual(paragraphs('Un.\nDeux.\n\n\nTrois.'), ['Un. Deux.', 'Trois.']);
  const tokens = tokenize('Il pleut. Nous restons à la maison ce soir ! Demain, peut-être.');
  const i = tokens.findIndex((t) => t.text === 'maison');
  assert.equal(sentenceAt(tokens, i), 'Nous restons à la maison ce soir !');
  assert.deepEqual(findInSentence('Je vais au marché.', ['vais']), [3, 7]);
  assert.equal(findInSentence('Je vais au marché.', ['aller']), null);
});
