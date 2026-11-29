// Spot checks for the conjugator. The full table of ~7,000 verbs was also
// compared against the Verbiste conjugation templates during development
// (99.7% of verbs identical in every simple tense); these cases pin down
// each rule and irregular family so regressions show up here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conjugate, withPronouns, allForms } from '../public/js/lib/conjugate.js';
import { createLemmatizer, describe } from '../public/js/lib/lemma.js';

const json = JSON.parse(readFileSync(new URL('../public/verbs.json', import.meta.url), 'utf8')).verbs;
const groups = new Map();
json.first_group.forEach((v) => groups.set(v, 1));
json.second_group.forEach((v) => groups.set(v, 2));
json.third_group.forEach((v) => groups.set(v, 3));
const c = (v) => conjugate(v, { groups });

test('regular -er verbs and their spelling changes', () => {
  assert.deepEqual(c('parler').forms.present, ['parle', 'parles', 'parle', 'parlons', 'parlez', 'parlent']);
  assert.equal(c('manger').forms.present[3], 'mangeons');
  assert.equal(c('manger').forms.imparfait[0], 'mangeais');
  assert.equal(c('manger').forms.imparfait[3], 'mangions');
  assert.equal(c('commencer').forms.passeSimple[3], 'commençâmes');
  assert.equal(c('commencer').forms.passeSimple[5], 'commencèrent');
  assert.equal(c('lever').forms.present[0], 'lève');
  assert.equal(c('lever').forms.futur[0], 'lèverai');
  assert.equal(c('appeler').forms.present[5], 'appellent');
  assert.equal(c('jeter').forms.futur[0], 'jetterai');
  assert.equal(c('acheter').forms.present[0], 'achète');
  assert.equal(c('préférer').forms.present[0], 'préfère');
  assert.equal(c('préférer').forms.present[3], 'préférons');
  assert.equal(c('nettoyer').forms.present[0], 'nettoie');
  assert.equal(c('envoyer').forms.futur[0], 'enverrai');
  assert.equal(c('protéger').forms.present[3], 'protégeons');
  assert.equal(c('protéger').forms.present[0], 'protège');
});

test('doubled consonants and vowel clusters do not take a grave accent', () => {
  assert.equal(c('serrer').forms.present[0], 'serre');
  assert.equal(c('interpeller').forms.present[0], 'interpelle');
  assert.equal(c('perler').forms.present[0], 'perle');
  assert.equal(c('réguler').forms.present[0], 'régule');
  assert.equal(c('briefer').forms.present[0], 'briefe');
});

test('second group and the -re type', () => {
  assert.deepEqual(c('finir').forms.present, ['finis', 'finis', 'finit', 'finissons', 'finissez', 'finissent']);
  assert.equal(c('choisir').forms.subjonctif[3], 'choisissions');
  assert.equal(c('haïr').forms.present[0], 'hais');
  assert.equal(c('haïr').forms.passeSimple[3], 'haïmes');
  assert.equal(c('répartir').forms.present[3], 'répartissons', 'répartir is not conjugated like partir');
  assert.equal(c('éblouir').forms.present[3], 'éblouissons');
  assert.deepEqual(c('vendre').forms.present, ['vends', 'vends', 'vend', 'vendons', 'vendez', 'vendent']);
  assert.equal(c('rompre').forms.present[2], 'rompt');
  assert.equal(c('vendre').participles.past, 'vendu');
});

test('irregular verbs and their families', () => {
  assert.deepEqual(c('aller').forms.present, ['vais', 'vas', 'va', 'allons', 'allez', 'vont']);
  assert.equal(c('aller').forms.futur[0], 'irai');
  assert.deepEqual(c('être').forms.subjonctif, ['sois', 'sois', 'soit', 'soyons', 'soyez', 'soient']);
  assert.equal(c('avoir').forms.passeSimple[2], 'eut');
  assert.equal(c('faire').forms.present[4], 'faites');
  assert.equal(c('satisfaire').forms.present[4], 'satisfaites');
  assert.equal(c('dire').forms.present[4], 'dites');
  assert.equal(c('contredire').forms.present[4], 'contredisez');
  assert.equal(c('comprendre').forms.present[5], 'comprennent');
  assert.equal(c('devenir').forms.passeSimple[3], 'devînmes');
  assert.equal(c('tenir').forms.subjonctifImparfait[2], 'tînt');
  assert.equal(c('prévoir').forms.futur[0], 'prévoirai');
  assert.equal(c('recevoir').forms.present[5], 'reçoivent');
  assert.equal(c('ouvrir').participles.past, 'ouvert');
  assert.equal(c('peindre').forms.present[3], 'peignons');
  assert.equal(c('nuire').participles.past, 'nui');
  assert.equal(c('conduire').participles.past, 'conduit');
  assert.equal(c('naître').forms.passeSimple[0], 'naquis');
  assert.equal(c('croître').forms.passeSimple[0], 'crûs');
  assert.equal(c('accroître').forms.passeSimple[0], 'accrus');
  assert.equal(c('extraire').forms.passeSimple, null, 'traire has no passé simple');
  assert.equal(c('vivre').forms.passeSimple[0], 'vécus');
  assert.equal(c('émouvoir').participles.past, 'ému');
  assert.equal(c('mourir').participles.past, 'mort');
});

test('impersonal verbs only exist with il', () => {
  assert.deepEqual(c('falloir').forms.present, [null, null, 'faut', null, null, null]);
  assert.equal(c('falloir').forms.futur[2], 'faudra');
  assert.equal(c('falloir').participles.present, null);
  assert.equal(c('neiger').forms.present[2], 'neige');
  assert.equal(c('neiger').forms.present[0], null);
});

test('compound tenses use the right auxiliary and agreement', () => {
  assert.equal(c('parler').auxiliary, 'avoir');
  assert.deepEqual(withPronouns(c('parler'), 'passeCompose').slice(0, 2), ["j'ai parlé", 'tu as parlé']);
  assert.equal(c('aller').auxiliary, 'être');
  assert.equal(withPronouns(c('aller'), 'passeCompose')[3], 'nous sommes allé(e)s');
  assert.equal(withPronouns(c('partir'), 'plusQueParfait')[0], "j'étais parti(e)");
  assert.equal(c('monter').bothAux, true);
  assert.equal(c('renaître').forms.passeCompose, null, 'renaître has no past participle');
});

test('pronominal verbs, elision and the subjunctive', () => {
  const r = c('se lever');
  assert.equal(r.auxiliary, 'être');
  assert.deepEqual(withPronouns(r, 'present').slice(0, 3), ['je me lève', 'tu te lèves', 'il/elle se lève']);
  assert.equal(withPronouns(r, 'passeCompose')[1], "tu t'es levé(e)");
  assert.deepEqual(withPronouns(r, 'imperatif'), ['lève-toi', 'levons-nous', 'levez-vous']);
  assert.equal(withPronouns(c("s'asseoir"), 'present')[0], "je m'assieds");
  assert.equal(withPronouns(c('habiter'), 'present')[0], "j'habite");
  assert.equal(withPronouns(c('hurler'), 'present')[0], 'je hurle', 'aspirated h does not elide');
  assert.equal(withPronouns(c('aller'), 'subjonctif')[2], "qu'il/elle aille");
  assert.equal(withPronouns(c('avoir'), 'subjonctif')[0], "que j'aie");
});

test('unknown or defective verbs return null instead of a guess', () => {
  assert.equal(c('clore'), null);
  assert.equal(c('gésir'), null);
  assert.equal(c('xyz'), null);
  assert.equal(c('deux mots'), null);
  assert.equal(c(''), null);
});

test('participle variants are listed for recognition', () => {
  const forms = allForms(c('aller'));
  for (const f of ['allé', 'allée', 'allés', 'allées', 'allant', 'vont', 'irai', 'aille']) assert.ok(forms.has(f), f);
  assert.ok(allForms(c('devoir')).has('due'));
});

test('lemmatizer finds infinitives behind forms', () => {
  const { lookup } = createLemmatizer(groups);
  const infs = (w) => [...new Set(lookup(w).map((h) => h.infinitive))].sort();
  assert.deepEqual(infs('vont'), ['aller']);
  assert.deepEqual(infs('mangeons'), ['manger']);
  assert.deepEqual(infs('commençais'), ['commencer']);
  assert.deepEqual(infs('lèverons'), ['lever']);
  assert.deepEqual(infs('appellent'), ['appeler']);
  assert.deepEqual(infs('nettoie'), ['nettoyer']);
  assert.deepEqual(infs('finissions'), ['finir']);
  assert.deepEqual(infs('vendu'), ['vendre']);
  assert.deepEqual(infs('suis'), ['suivre', 'être']);
  assert.deepEqual(infs('comprirent'), ['comprendre']);
  assert.deepEqual(infs('maison'), []);
  const fut = lookup('serons').find((h) => h.infinitive === 'être');
  assert.equal(describe(fut), 'futur simple, nous');
  assert.equal(describe(lookup('allée')[0]), 'participe passé');
});
