// French verb conjugation, offline. Pure module.
//
// Covers regular -er verbs (with their spelling changes), regular -ir
// verbs of the second group, regular -re verbs like vendre, and the common
// irregular verbs together with their prefixed families (prendre,
// comprendre, apprendre...). Unknown verbs return null so the caller can
// say so instead of guessing.

import { fold } from './french.js';

export const PERSONS = ['je', 'tu', 'il/elle', 'nous', 'vous', 'ils/elles'];

export const TENSES = [
  { id: 'present', mood: 'Indicatif', label: 'Présent', en: 'present' },
  { id: 'passeCompose', mood: 'Indicatif', label: 'Passé composé', en: 'perfect', aux: 'present' },
  { id: 'imparfait', mood: 'Indicatif', label: 'Imparfait', en: 'imperfect' },
  { id: 'plusQueParfait', mood: 'Indicatif', label: 'Plus-que-parfait', en: 'pluperfect', aux: 'imparfait' },
  { id: 'passeSimple', mood: 'Indicatif', label: 'Passé simple', en: 'simple past', literary: true },
  { id: 'futur', mood: 'Indicatif', label: 'Futur simple', en: 'future' },
  { id: 'futurAnterieur', mood: 'Indicatif', label: 'Futur antérieur', en: 'future perfect', aux: 'futur' },
  { id: 'conditionnel', mood: 'Conditionnel', label: 'Présent', en: 'conditional' },
  { id: 'conditionnelPasse', mood: 'Conditionnel', label: 'Passé', en: 'conditional perfect', aux: 'conditionnel' },
  { id: 'subjonctif', mood: 'Subjonctif', label: 'Présent', en: 'subjunctive' },
  { id: 'subjonctifPasse', mood: 'Subjonctif', label: 'Passé', en: 'past subjunctive', aux: 'subjonctif' },
  { id: 'subjonctifImparfait', mood: 'Subjonctif', label: 'Imparfait', en: 'imperfect subjunctive', literary: true },
  { id: 'imperatif', mood: 'Impératif', label: 'Présent', en: 'imperative' }
];

export const TENSE_BY_ID = Object.fromEntries(TENSES.map((t) => [t.id, t]));

const IMP = ['ais', 'ais', 'ait', 'ions', 'iez', 'aient'];
const FUT = ['ai', 'as', 'a', 'ons', 'ez', 'ont'];
const PS = {
  a: ['ai', 'as', 'a', 'âmes', 'âtes', 'èrent'],
  i: ['is', 'is', 'it', 'îmes', 'îtes', 'irent'],
  u: ['us', 'us', 'ut', 'ûmes', 'ûtes', 'urent'],
  in: ['ins', 'ins', 'int', 'înmes', 'întes', 'inrent']
};
const SUBJ_IMP = {
  a: ['asse', 'asses', 'ât', 'assions', 'assiez', 'assent'],
  i: ['isse', 'isses', 'ît', 'issions', 'issiez', 'issent'],
  u: ['usse', 'usses', 'ût', 'ussions', 'ussiez', 'ussent'],
  in: ['insse', 'insses', 'înt', 'inssions', 'inssiez', 'inssent']
};

// ---------- First group (-er) ----------

// -eler / -eter verbs written with è instead of a doubled consonant.
const E_GRAVE_ELER_ETER = new Set([
  'acheter', 'racheter', 'geler', 'dégeler', 'congeler', 'surgeler', 'regeler', 'peler', 'modeler', 'remodeler',
  'harceler', 'celer', 'déceler', 'receler', 'ciseler', 'démanteler', 'écarteler', 'marteler', 'crocheter',
  'fureter', 'haleter', 'corseter', 'bégueter', 'aciseler', 'décongeler', 'recongeler', 'embreler', 'encasteler',
  'épinceler', 'émoucheter', 'fileter', 'jarreter', 'préacheter', 'valeter', 'vergeter', 'videler'
]);

// e or é followed by one consonant sound before the ending: a single
// consonant (optionally + l or r, as in "sevrer"), or ch/gn/qu/gu/ç.
const CLUSTER = '(?:[bcdfgjkmnpstvz][lr]?|[lr]|ch|gn|qu|gu|ç)';
const MUTE_E = new RegExp(`(?<![aeiouyéèêëïîôûü])e(${CLUSTER})$`);
const ACUTE_E = new RegExp(`é(${CLUSTER})$`);

function firstSg(stem, inf) {
  return /^[aeiouyhâéèêîôû]/.test(stem) && !ASPIRATED_H_VERBS.has(inf) ? `j'${stem}` : `je ${stem}`;
}

function soft(stem, ending) {
  if (/^[aâoô]/.test(ending)) {
    if (stem.endsWith('c')) return `${stem.slice(0, -1)}ç${ending}`;
    if (stem.endsWith('g')) return `${stem}e${ending}`;
  }
  return stem + ending;
}

function firstGroup(inf) {
  const stem = inf.slice(0, -2);
  const notes = [];
  let strong = stem;
  let fut = inf;
  if (/[ou]y$/.test(stem) || /ay$/.test(stem)) {
    strong = `${stem.slice(0, -1)}i`;
    fut = `${strong}er`;
    notes.push(`y becomes i before a silent e: ${firstSg(strong, inf)}e.`);
  } else if (/e[lt]$/.test(stem) && /(eler|eter)$/.test(inf) && !E_GRAVE_ELER_ETER.has(inf)) {
    strong = stem + stem.slice(-1);
    fut = `${strong}er`;
    notes.push(`The ${stem.slice(-1)} doubles before a silent ending: ${firstSg(strong, inf)}e, ${firstSg(fut, inf)}ai.`);
  } else if (MUTE_E.test(stem)) {
    strong = stem.replace(MUTE_E, 'è$1');
    fut = `${strong}er`;
    notes.push(`e becomes è before a silent ending: ${firstSg(strong, inf)}e, ${firstSg(fut, inf)}ai.`);
  } else if (ACUTE_E.test(stem)) {
    strong = stem.replace(ACUTE_E, 'è$1');
    // Traditional spelling keeps é in the future: je préférerai.
    notes.push(`é becomes è before a silent ending (${firstSg(strong, inf)}e) but not in the future (${firstSg(fut, inf)}ai).`);
  }
  if (stem.endsWith('c')) notes.push(`c becomes ç before a and o: nous ${soft(stem, 'ons')}.`);
  if (stem.endsWith('g')) notes.push(`g becomes ge before a and o: nous ${soft(stem, 'ons')}.`);
  if (inf === 'envoyer' || inf === 'renvoyer') {
    fut = `${inf.slice(0, -5)}verr`;
    notes.push(`Irregular future: j'${fut}ai.`);
  }
  return {
    notes,
    present: [`${strong}e`, `${strong}es`, `${strong}e`, soft(stem, 'ons'), `${stem}ez`, `${strong}ent`],
    imparfait: IMP.map((e) => soft(stem, e)),
    futur: FUT.map((e) => fut + e),
    conditionnel: IMP.map((e) => fut + e),
    passeSimple: PS.a.map((e) => soft(stem, e)),
    subjonctif: [`${strong}e`, `${strong}es`, `${strong}e`, `${stem}ions`, `${stem}iez`, `${strong}ent`],
    subjonctifImparfait: SUBJ_IMP.a.map((e) => soft(stem, e)),
    imperatif: [`${strong}e`, soft(stem, 'ons'), `${stem}ez`],
    participePresent: soft(stem, 'ant'),
    participePasse: `${stem}é`
  };
}

// ---------- Generic expansion for the other verbs ----------

/**
 * m: { pres[6], fut (stem), ps: [stem, type], pp, impStem?, subj?, impv?, ppr?, psForms?, subjImpForms? }
 */
function expand(m) {
  const impStem = m.impStem ?? m.pres[3].replace(/ons$/, '');
  const [psStem, psType] = m.ps || [];
  const s3 = (m.pres[5] ?? '').replace(/ent$/, '');
  const tu = m.pres[1] ?? '';
  return {
    present: m.pres,
    imparfait: IMP.map((e) => impStem + e),
    futur: FUT.map((e) => m.fut + e),
    conditionnel: IMP.map((e) => m.fut + e),
    passeSimple: m.psForms ?? (psType ? PS[psType].map((e) => psStem + e) : null),
    subjonctif: m.subj ?? [`${s3}e`, `${s3}es`, `${s3}e`, `${impStem}ions`, `${impStem}iez`, `${s3}ent`],
    subjonctifImparfait: m.subjImpForms ?? (psType ? SUBJ_IMP[psType].map((e) => psStem + e) : null),
    imperatif: m.impv === null ? null : (m.impv ?? [/(es|vas)$/.test(tu) ? tu.slice(0, -1) : tu, m.pres[3], m.pres[4]]),
    participePresent: 'ppr' in m ? m.ppr : `${impStem}ant`,
    participePasse: m.pp
  };
}

function secondGroup(inf) {
  const stem = inf.slice(0, -2);
  if (inf === 'haïr') {
    return { ...expand({
      pres: ['hais', 'hais', 'hait', 'haïssons', 'haïssez', 'haïssent'], fut: 'haïr', ps: ['ha', 'i'], pp: 'haï',
      psForms: ['haïs', 'haïs', 'haït', 'haïmes', 'haïtes', 'haïrent'],
      subjImpForms: ['haïsse', 'haïsses', 'haït', 'haïssions', 'haïssiez', 'haïssent'],
      impv: ['hais', 'haïssons', 'haïssez']
    }) };
  }
  return { ...expand({
    pres: [`${stem}is`, `${stem}is`, `${stem}it`, `${stem}issons`, `${stem}issez`, `${stem}issent`],
    fut: inf, ps: [stem, 'i'], pp: `${stem}i`
  }) };
}

function vendreType(inf) {
  const base = inf.slice(0, -2);
  return expand({
    pres: [`${base}s`, `${base}s`, base.endsWith('p') ? `${base}t` : base, `${base}ons`, `${base}ez`, `${base}ent`],
    fut: inf.slice(0, -1), ps: [base, 'i'], pp: `${base}u`
  });
}

// ---------- Irregular models ----------
// Each takes the prefix of a family member and returns an expand() model.

const P = (p, list) => list.map((x) => p + x);

const MODELS = {
  'être': () => ({ pres: ['suis', 'es', 'est', 'sommes', 'êtes', 'sont'], impStem: 'ét', fut: 'ser', ps: ['f', 'u'], pp: 'été',
    subj: ['sois', 'sois', 'soit', 'soyons', 'soyez', 'soient'], impv: ['sois', 'soyons', 'soyez'], ppr: 'étant' }),
  avoir: () => ({ pres: ['ai', 'as', 'a', 'avons', 'avez', 'ont'], fut: 'aur', ps: ['e', 'u'], pp: 'eu',
    subj: ['aie', 'aies', 'ait', 'ayons', 'ayez', 'aient'], impv: ['aie', 'ayons', 'ayez'], ppr: 'ayant' }),
  aller: () => ({ pres: ['vais', 'vas', 'va', 'allons', 'allez', 'vont'], fut: 'ir', ps: ['all', 'a'], pp: 'allé',
    subj: ['aille', 'ailles', 'aille', 'allions', 'alliez', 'aillent'] }),
  faire: (p) => ({ pres: P(p, ['fais', 'fais', 'fait', 'faisons', 'faites', 'font']), fut: `${p}fer`, ps: [`${p}f`, 'i'], pp: `${p}fait`,
    subj: P(p, ['fasse', 'fasses', 'fasse', 'fassions', 'fassiez', 'fassent']) }),
  dire: (p) => ({ pres: P(p, ['dis', 'dis', 'dit', 'disons', ['', 're'].includes(p) ? 'dites' : 'disez', 'disent']), fut: `${p}dir`, ps: [`${p}d`, 'i'], pp: `${p}dit` }),
  pouvoir: () => ({ pres: ['peux', 'peux', 'peut', 'pouvons', 'pouvez', 'peuvent'], fut: 'pourr', ps: ['p', 'u'], pp: 'pu',
    subj: ['puisse', 'puisses', 'puisse', 'puissions', 'puissiez', 'puissent'], impv: null }),
  vouloir: () => ({ pres: ['veux', 'veux', 'veut', 'voulons', 'voulez', 'veulent'], fut: 'voudr', ps: ['voul', 'u'], pp: 'voulu',
    subj: ['veuille', 'veuilles', 'veuille', 'voulions', 'vouliez', 'veuillent'], impv: ['veuille', 'veuillons', 'veuillez'] }),
  savoir: () => ({ pres: ['sais', 'sais', 'sait', 'savons', 'savez', 'savent'], fut: 'saur', ps: ['s', 'u'], pp: 'su',
    subj: ['sache', 'saches', 'sache', 'sachions', 'sachiez', 'sachent'], impv: ['sache', 'sachons', 'sachez'], ppr: 'sachant' }),
  devoir: (p) => ({ pres: P(p, ['dois', 'dois', 'doit', 'devons', 'devez', 'doivent']), fut: `${p}devr`, ps: [`${p}d`, 'u'], pp: `${p}dû` }),
  voir: (p) => ({ pres: P(p, ['vois', 'vois', 'voit', 'voyons', 'voyez', 'voient']), fut: p === 'pré' ? 'prévoir' : `${p}verr`, ps: [`${p}v`, 'i'], pp: `${p}vu` }),
  venir: (p) => ({ pres: P(p, ['viens', 'viens', 'vient', 'venons', 'venez', 'viennent']), fut: `${p}viendr`, ps: [`${p}v`, 'in'], pp: `${p}venu` }),
  tenir: (p) => ({ pres: P(p, ['tiens', 'tiens', 'tient', 'tenons', 'tenez', 'tiennent']), fut: `${p}tiendr`, ps: [`${p}t`, 'in'], pp: `${p}tenu` }),
  prendre: (p) => ({ pres: P(p, ['prends', 'prends', 'prend', 'prenons', 'prenez', 'prennent']), fut: `${p}prendr`, ps: [`${p}pr`, 'i'], pp: `${p}pris` }),
  mettre: (p) => ({ pres: P(p, ['mets', 'mets', 'met', 'mettons', 'mettez', 'mettent']), fut: `${p}mettr`, ps: [`${p}m`, 'i'], pp: `${p}mis` }),
  courir: (p) => ({ pres: P(p, ['cours', 'cours', 'court', 'courons', 'courez', 'courent']), fut: `${p}courr`, ps: [`${p}cour`, 'u'], pp: `${p}couru` }),
  mourir: () => ({ pres: ['meurs', 'meurs', 'meurt', 'mourons', 'mourez', 'meurent'], fut: 'mourr', ps: ['mour', 'u'], pp: 'mort' }),
  fuir: (p) => ({ pres: P(p, ['fuis', 'fuis', 'fuit', 'fuyons', 'fuyez', 'fuient']), fut: `${p}fuir`, ps: [`${p}fu`, 'i'], pp: `${p}fui` }),
  'quérir': (p) => ({ pres: P(p, ['quiers', 'quiers', 'quiert', 'quérons', 'quérez', 'quièrent']), fut: `${p}querr`, ps: [`${p}qu`, 'i'], pp: `${p}quis` }),
  aillir: (p) => ({ pres: P(p, ['aille', 'ailles', 'aille', 'aillons', 'aillez', 'aillent']), fut: `${p}aillir`, ps: [`${p}aill`, 'i'], pp: `${p}ailli` }),
  'vêtir': (p) => ({ pres: P(p, ['vêts', 'vêts', 'vêt', 'vêtons', 'vêtez', 'vêtent']), fut: `${p}vêtir`, ps: [`${p}vêt`, 'i'], pp: `${p}vêtu` }),
  raire: (p) => ({ pres: P(p, ['rais', 'rais', 'rait', 'rayons', 'rayez', 'raient']), fut: `${p}rair`, ps: null, pp: `${p}rait` }),
  'croître': (p) => (p
    ? { pres: P(p, ['crois', 'crois', 'croît', 'croissons', 'croissez', 'croissent']), fut: `${p}croîtr`, ps: [`${p}cr`, 'u'], pp: `${p}cru` }
    : { pres: ['croîs', 'croîs', 'croît', 'croissons', 'croissez', 'croissent'], fut: 'croîtr', ps: ['cr', 'u'], pp: 'crû',
        psForms: ['crûs', 'crûs', 'crût', 'crûmes', 'crûtes', 'crûrent'],
        subjImpForms: ['crûsse', 'crûsses', 'crût', 'crûssions', 'crûssiez', 'crûssent'] }),
  ire: (p) => ({ pres: P(p, ['is', 'is', 'it', 'isons', 'isez', 'isent']), fut: `${p}ir`, ps: [p, 'i'], pp: { suff: 'suffi', conf: 'confit', circonc: 'circoncis' }[p] }),
  maudire: () => ({ pres: ['maudis', 'maudis', 'maudit', 'maudissons', 'maudissez', 'maudissent'], fut: 'maudir', ps: ['maud', 'i'], pp: 'maudit' }),
  mouvoir: (p) => ({ pres: P(p, ['meus', 'meus', 'meut', 'mouvons', 'mouvez', 'meuvent']), fut: `${p}mouvr`, ps: [`${p}m`, 'u'], pp: p ? `${p}mu` : 'mû' }),
  pourvoir: () => ({ pres: ['pourvois', 'pourvois', 'pourvoit', 'pourvoyons', 'pourvoyez', 'pourvoient'], fut: 'pourvoir', ps: ['pourv', 'u'], pp: 'pourvu' }),
  soudre: (p) => ({ pres: P(p, ['sous', 'sous', 'sout', 'solvons', 'solvez', 'solvent']), fut: `${p}soudr`, ps: null, pp: `${p}sous` }),
  moudre: (p) => ({ pres: P(p, ['mouds', 'mouds', 'moud', 'moulons', 'moulez', 'moulent']), fut: `${p}moudr`, ps: [`${p}moul`, 'u'], pp: `${p}moulu` }),
  cueillir: (p) => ({ pres: P(p, ['cueille', 'cueilles', 'cueille', 'cueillons', 'cueillez', 'cueillent']), fut: `${p}cueiller`, ps: [`${p}cueill`, 'i'], pp: `${p}cueilli` }),
  bouillir: () => ({ pres: ['bous', 'bous', 'bout', 'bouillons', 'bouillez', 'bouillent'], fut: 'bouillir', ps: ['bouill', 'i'], pp: 'bouilli' }),
  cevoir: (p) => ({ pres: P(p, ['çois', 'çois', 'çoit', 'cevons', 'cevez', 'çoivent']), fut: `${p}cevr`, ps: [`${p}ç`, 'u'], pp: `${p}çu` }),
  asseoir: (p) => ({ pres: P(p, ['assieds', 'assieds', 'assied', 'asseyons', 'asseyez', 'asseyent']), fut: `${p}assiér`, ps: [`${p}ass`, 'i'], pp: `${p}assis` }),
  valoir: (p) => ({ pres: P(p, ['vaux', 'vaux', 'vaut', 'valons', 'valez', 'valent']), fut: `${p}vaudr`, ps: [`${p}val`, 'u'], pp: `${p}valu`,
    subj: p === 'pré' ? undefined : P(p, ['vaille', 'vailles', 'vaille', 'valions', 'valiez', 'vaillent']) }),
  falloir: () => ({ pres: [null, null, 'faut', null, null, null], impStem: 'fall', fut: 'faudr', ps: ['fall', 'u'], pp: 'fallu',
    subj: [null, null, 'faille', null, null, null], impv: null, ppr: null }),
  pleuvoir: () => ({ pres: [null, null, 'pleut', null, null, 'pleuvent'], impStem: 'pleuv', fut: 'pleuvr', ps: ['pl', 'u'], pp: 'plu',
    subj: [null, null, 'pleuve', null, null, 'pleuvent'], impv: null }),
  croire: () => ({ pres: ['crois', 'crois', 'croit', 'croyons', 'croyez', 'croient'], fut: 'croir', ps: ['cr', 'u'], pp: 'cru' }),
  boire: () => ({ pres: ['bois', 'bois', 'boit', 'buvons', 'buvez', 'boivent'], fut: 'boir', ps: ['b', 'u'], pp: 'bu' }),
  vivre: (p) => ({ pres: P(p, ['vis', 'vis', 'vit', 'vivons', 'vivez', 'vivent']), fut: `${p}vivr`, ps: [`${p}véc`, 'u'], pp: `${p}vécu` }),
  suivre: (p) => ({ pres: P(p, ['suis', 'suis', 'suit', 'suivons', 'suivez', 'suivent']), fut: `${p}suivr`, ps: [`${p}suiv`, 'i'], pp: `${p}suivi` }),
  lire: (p) => ({ pres: P(p, ['lis', 'lis', 'lit', 'lisons', 'lisez', 'lisent']), fut: `${p}lir`, ps: [`${p}l`, 'u'], pp: `${p}lu` }),
  crire: (p) => ({ pres: P(p, ['cris', 'cris', 'crit', 'crivons', 'crivez', 'crivent']), fut: `${p}crir`, ps: [`${p}criv`, 'i'], pp: `${p}crit` }),
  uire: (p) => ({ pres: P(p, ['uis', 'uis', 'uit', 'uisons', 'uisez', 'uisent']), fut: `${p}uir`, ps: [`${p}uis`, 'i'],
    pp: ['n', 'l', 'rel'].includes(p) ? `${p}ui` : `${p}uit` }),
  'aître': (p) => ({ pres: P(p, ['ais', 'ais', 'aît', 'aissons', 'aissez', 'aissent']), fut: `${p}aîtr`, ps: [p, 'u'], pp: `${p}u` }),
  'naître': (p) => ({ pres: P(p, ['nais', 'nais', 'naît', 'naissons', 'naissez', 'naissent']), fut: `${p}naîtr`, ps: [`${p}naqu`, 'i'], pp: p ? null : 'né' }),
  plaire: (p) => ({ pres: P(p, ['plais', 'plais', 'plaît', 'plaisons', 'plaisez', 'plaisent']), fut: `${p}plair`, ps: [`${p}pl`, 'u'], pp: `${p}plu` }),
  taire: () => ({ pres: ['tais', 'tais', 'tait', 'taisons', 'taisez', 'taisent'], fut: 'tair', ps: ['t', 'u'], pp: 'tu' }),
  rire: (p) => ({ pres: P(p, ['ris', 'ris', 'rit', 'rions', 'riez', 'rient']), fut: `${p}rir`, ps: [`${p}r`, 'i'], pp: `${p}ri` }),
  ndre: (p) => ({ pres: P(p, ['ns', 'ns', 'nt', 'gnons', 'gnez', 'gnent']), fut: `${p}ndr`, ps: [`${p}gn`, 'i'], pp: `${p}nt` }),
  battre: (p) => ({ pres: P(p, ['bats', 'bats', 'bat', 'battons', 'battez', 'battent']), fut: `${p}battr`, ps: [`${p}batt`, 'i'], pp: `${p}battu` }),
  vaincre: (p) => ({ pres: P(p, ['vaincs', 'vaincs', 'vainc', 'vainquons', 'vainquez', 'vainquent']), fut: `${p}vaincr`, ps: [`${p}vainqu`, 'i'], pp: `${p}vaincu` }),
  clure: (p) => ({ pres: P(p, ['clus', 'clus', 'clut', 'cluons', 'cluez', 'cluent']), fut: `${p}clur`, ps: [`${p}cl`, 'u'], pp: ['in', 'oc'].includes(p) ? `${p}clus` : `${p}clu` }),
  'résoudre': () => ({ pres: ['résous', 'résous', 'résout', 'résolvons', 'résolvez', 'résolvent'], fut: 'résoudr', ps: ['résol', 'u'], pp: 'résolu' }),
  coudre: (p) => ({ pres: P(p, ['couds', 'couds', 'coud', 'cousons', 'cousez', 'cousent']), fut: `${p}coudr`, ps: [`${p}cous`, 'i'], pp: `${p}cousu` }),
  // partir, dormir, sentir... : stem loses its last consonant in the singular.
  partirType: (p, inf) => {
    const base = inf.slice(0, -2);
    const sing = base.slice(0, -1);
    return { pres: [`${sing}s`, `${sing}s`, `${sing}t`, `${base}ons`, `${base}ez`, `${base}ent`], fut: inf, ps: [base, 'i'], pp: `${base}i` };
  },
  // ouvrir, offrir, couvrir, souffrir: present like -er verbs, participle in -ert.
  ouvrirType: (p, inf) => {
    const base = inf.slice(0, -2);
    return { pres: [`${base}e`, `${base}es`, `${base}e`, `${base}ons`, `${base}ez`, `${base}ent`], fut: inf, ps: [base, 'i'], pp: `${base.slice(0, -1)}ert` };
  }
};

// Family members: verb -> [model, prefix]
const FAMILY = new Map();
function family(model, verbs, toPrefix) {
  for (const v of verbs) FAMILY.set(v, [model, toPrefix(v)]);
}
const strip = (suffix) => (v) => v.slice(0, v.length - suffix.length);

family('être', ['être'], () => '');
family('avoir', ['avoir'], () => '');
family('aller', ['aller'], () => '');
family('faire', ['faire', 'défaire', 'refaire', 'satisfaire', 'contrefaire', 'parfaire', 'surfaire', 'redéfaire'], strip('faire'));
family('dire', ['dire', 'redire', 'contredire', 'interdire', 'prédire', 'médire', 'dédire'], strip('dire'));
family('pouvoir', ['pouvoir'], () => '');
family('vouloir', ['vouloir'], () => '');
family('savoir', ['savoir'], () => '');
family('devoir', ['devoir', 'redevoir'], strip('devoir'));
family('voir', ['voir', 'revoir', 'entrevoir', 'prévoir'], strip('voir'));
family('venir', ['venir', 'devenir', 'revenir', 'parvenir', 'intervenir', 'survenir', 'provenir', 'advenir', 'convenir', 'prévenir', 'subvenir', 'contrevenir', 'circonvenir', 'souvenir', 'redevenir', 'disconvenir', 'obvenir'], strip('venir'));
family('tenir', ['tenir', 'appartenir', 'contenir', 'détenir', 'entretenir', 'maintenir', 'obtenir', 'retenir', 'soutenir', 'abstenir'], strip('tenir'));
family('prendre', ['prendre', 'apprendre', 'comprendre', 'entreprendre', 'reprendre', 'surprendre', 'méprendre', 'désapprendre', 'réapprendre', 'déprendre', 'éprendre'], strip('prendre'));
family('mettre', ['mettre', 'admettre', 'commettre', 'compromettre', 'démettre', 'émettre', 'omettre', 'permettre', 'promettre', 'remettre', 'soumettre', 'transmettre', 'entremettre', 'retransmettre', 'réadmettre'], strip('mettre'));
family('courir', ['courir', 'accourir', 'concourir', 'discourir', 'encourir', 'parcourir', 'recourir', 'secourir'], strip('courir'));
family('mourir', ['mourir'], () => '');
family('fuir', ['fuir', 'enfuir'], strip('fuir'));
family('quérir', ['acquérir', 'conquérir', 'reconquérir', 'requérir', 'enquérir'], strip('quérir'));
family('aillir', ['assaillir', 'défaillir', 'tressaillir'], strip('aillir'));
family('vêtir', ['vêtir', 'dévêtir', 'revêtir'], strip('vêtir'));
family('raire', ['traire', 'distraire', 'extraire', 'soustraire', 'abstraire', 'attraire', 'rentraire', 'retraire'], strip('raire'));
family('croître', ['croître', 'accroître', 'décroître', 'recroître'], strip('croître'));
family('ire', ['suffire', 'confire', 'circoncire'], strip('ire'));
family('maudire', ['maudire'], () => '');
family('mouvoir', ['mouvoir', 'émouvoir', 'promouvoir'], strip('mouvoir'));
family('pourvoir', ['pourvoir'], () => '');
family('soudre', ['dissoudre', 'absoudre', 'autodissoudre'], strip('soudre'));
family('moudre', ['moudre', 'émoudre', 'remoudre'], strip('moudre'));
family('cueillir', ['cueillir', 'accueillir', 'recueillir'], strip('cueillir'));
family('bouillir', ['bouillir'], () => '');
family('cevoir', ['recevoir', 'apercevoir', 'concevoir', 'décevoir', 'percevoir'], strip('cevoir'));
family('asseoir', ['asseoir', 'rasseoir'], strip('asseoir'));
family('valoir', ['valoir', 'revaloir', 'équivaloir', 'prévaloir'], strip('valoir'));
family('falloir', ['falloir'], () => '');
family('pleuvoir', ['pleuvoir'], () => '');
family('croire', ['croire'], () => '');
family('boire', ['boire'], () => '');
family('vivre', ['vivre', 'survivre', 'revivre'], strip('vivre'));
family('suivre', ['suivre', 'poursuivre', 'ensuivre'], strip('suivre'));
family('lire', ['lire', 'relire', 'élire', 'réélire'], strip('lire'));
family('crire', ['écrire', 'décrire', 'inscrire', 'prescrire', 'souscrire', 'transcrire', 'réécrire', 'récrire', 'circonscrire', 'proscrire', 'retranscrire', 'réinscrire'], strip('crire'));
family('uire', ['conduire', 'reconduire', 'éconduire', 'construire', 'reconstruire', 'détruire', 'instruire', 'produire', 'reproduire', 'traduire', 'réduire', 'introduire', 'séduire', 'déduire', 'induire', 'enduire', 'cuire', 'recuire', 'nuire', 'luire', 'reluire', 'réintroduire', 'retraduire', 'surproduire', 'coproduire', 'autodétruire', 'déconstruire'], strip('uire'));
family('aître', ['connaître', 'reconnaître', 'méconnaître', 'paraître', 'apparaître', 'disparaître', 'comparaître', 'reparaître', 'transparaître', 'réapparaître', 'recomparaître'], strip('aître'));
family('naître', ['naître', 'renaître'], strip('naître'));
family('plaire', ['plaire', 'déplaire', 'complaire'], strip('plaire'));
family('taire', ['taire'], () => '');
family('rire', ['rire', 'sourire'], strip('rire'));
family('ndre', ['craindre', 'plaindre', 'contraindre', 'peindre', 'repeindre', 'dépeindre', 'éteindre', 'atteindre', 'teindre', 'déteindre', 'feindre', 'restreindre', 'astreindre', 'ceindre', 'enfreindre', 'étreindre', 'geindre', 'joindre', 'rejoindre', 'adjoindre', 'disjoindre', 'enjoindre', 'oindre', 'reteindre', 'rétreindre', 'empreindre', 'enceindre', 'conjoindre'], strip('ndre'));
family('battre', ['battre', 'abattre', 'combattre', 'débattre', 'rabattre', 'ébattre', 'rebattre', 'embattre', 'contrebattre'], strip('battre'));
family('vaincre', ['vaincre', 'convaincre'], strip('vaincre'));
family('clure', ['conclure', 'exclure', 'inclure', 'occlure'], strip('clure'));
family('résoudre', ['résoudre'], () => '');
family('coudre', ['coudre', 'découdre', 'recoudre'], strip('coudre'));
family('partirType', ['partir', 'repartir', 'départir', 'sortir', 'ressortir', 'dormir', 'endormir', 'rendormir', 'sentir', 'consentir', 'ressentir', 'pressentir', 'servir', 'desservir', 'resservir', 'mentir', 'démentir', 'repentir'], () => '');
family('ouvrirType', ['ouvrir', 'rouvrir', 'entrouvrir', 'rentrouvrir', 'couvrir', 'découvrir', 'recouvrir', 'redécouvrir', 'offrir', 'souffrir'], () => '');

// Second-group verbs missing from verbs.json or easy to confuse with an
// irregular family (répartir is not conjugated like partir).
const SECOND_GROUP_EXTRA = new Set(['répartir', 'impartir', 'assortir', 'réassortir', 'désassortir', 'asservir', 'haïr']);

// Verbs conjugated with être in compound tenses (when used without a
// direct object). Pronominal verbs always take être.
const ETRE = new Set([
  'aller', 'arriver', 'décéder', 'descendre', 'redescendre', 'devenir', 'redevenir', 'entrer', 'rentrer', 'monter', 'remonter',
  'mourir', 'naître', 'renaître', 'partir', 'repartir', 'rester', 'retourner', 'revenir', 'sortir', 'ressortir', 'tomber',
  'retomber', 'venir', 'parvenir', 'intervenir', 'survenir', 'provenir', 'advenir', 'apparaître', 'échoir'
]);
// Of those, verbs that take avoir with a direct object ("j'ai monté les valises").
export const BOTH_AUX = new Set(['descendre', 'redescendre', 'entrer', 'rentrer', 'monter', 'remonter', 'retourner', 'sortir', 'ressortir', 'passer']);

// Verbs starting with an aspirated h: no elision ("je hais", not "j'hais").
const ASPIRATED_H_VERBS = new Set([
  'haïr', 'hacher', 'haleter', 'hanter', 'happer', 'harceler', 'harasser', 'harnacher', 'harponner', 'hasarder', 'hâter',
  'hausser', 'héler', 'hennir', 'hérisser', 'heurter', 'hisser', 'hocher', 'honnir', 'hurler', 'huer', 'hululer', 'hiérarchiser'
]);

const IMPERSONAL = new Set(['falloir', 'pleuvoir', 'neiger', 'grêler', 'bruiner', 'advenir']);

// Defective or irregular -ir verbs that must not fall back to the finir pattern.
const NOT_SECOND_GROUP = new Set(['gésir', 'faillir', 'défaillir', 'matir', 'chauvir', 'saillir', 'ouïr', 'issir', 'férir', 'amuïr', 'bouillir']);

/** Clean user input: "Se lever " -> { inf: 'lever', pronominal: true } */
export function parseInfinitive(input) {
  let v = String(input ?? '').trim().toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ');
  let pronominal = false;
  const m = v.match(/^(se |s')(.+)$/);
  if (m) { pronominal = true; v = m[2].trim(); }
  return { inf: v, pronominal };
}

function groupOf(inf, groups) {
  if (SECOND_GROUP_EXTRA.has(inf)) return 2;
  const g = groups?.get?.(inf);
  if (g) return g;
  if (inf.endsWith('er') && inf !== 'aller') return 1;
  return null;
}

function compoundParts(pp, plural, etre) {
  if (!etre) return pp;
  if (!plural) return `${pp}(e)`;
  return pp.endsWith('s') ? `${pp}(es)` : `${pp}(e)s`;
}

/**
 * Conjugate a verb. `groups` is an optional Map of infinitive -> group
 * (1, 2 or 3) built from verbs.json; without it, -ir verbs that are not
 * in an irregular family are reported as unknown.
 * Returns null for verbs this module cannot conjugate reliably.
 */
export function conjugate(input, { groups } = {}) {
  const { inf, pronominal } = parseInfinitive(input);
  if (!inf || /\s/.test(inf) || !/^[a-zàâäçéèêëîïôöùûüœæ-]+$/.test(inf)) return null;

  let forms = null;
  let type = null;
  const g = groupOf(inf, groups);
  const fam = FAMILY.get(inf);

  if (NOT_SECOND_GROUP.has(inf) && !fam) return null;
  if (g === 2 && !fam) {
    forms = secondGroup(inf);
    type = 'ir';
  } else if (fam) {
    const [model, prefix] = fam;
    forms = expand(MODELS[model](prefix, inf));
    type = 'irregular';
  } else if (g === 1 || (inf.endsWith('er') && inf !== 'aller')) {
    forms = firstGroup(inf);
    type = 'er';
  } else if (/(?:[aeo]ndre|erdre|ordre|ompre)$/.test(inf) && !inf.endsWith('prendre')) {
    forms = vendreType(inf);
    type = 're';
  } else if (inf.endsWith('ir') && !inf.endsWith('ïr') && !/(?:oir|enir|quérir)$/.test(inf)) {
    forms = secondGroup(inf);
    type = 'ir';
  }
  if (!forms) return null;
  const notes = forms.notes || [];
  delete forms.notes;
  if (IMPERSONAL.has(inf)) {
    // Only "il" exists (and "ils" for pleuvoir: les critiques pleuvent).
    for (const t of TENSES) {
      if (t.aux || !forms[t.id]) continue;
      forms[t.id] = forms[t.id].map((f, i) => (i === 2 || (inf === 'pleuvoir' && i === 5) ? f : null));
    }
    forms.imperatif = null;
  }

  const etre = pronominal || ETRE.has(inf);
  const auxiliary = etre ? 'être' : 'avoir';
  const auxForms = expand(MODELS[etre ? 'être' : 'avoir'](''));
  const pp = forms.participePasse;
  for (const t of TENSES) {
    if (!t.aux) continue;
    forms[t.id] = pp ? auxForms[t.aux].map((a, i) => (forms.present[i] == null && IMPERSONAL.has(inf) ? null : `${a} ${compoundParts(pp, i >= 3, etre)}`)) : null;
  }

  return {
    infinitive: inf,
    display: pronominal ? `${/^[aeiouyhâéèêîôû]/.test(inf) && !ASPIRATED_H_VERBS.has(inf) ? "s'" : 'se '}${inf}` : inf,
    pronominal,
    type,
    group: type === 'er' ? 1 : type === 'ir' ? 2 : 3,
    notes,
    auxiliary,
    bothAux: BOTH_AUX.has(inf) && !pronominal,
    impersonal: IMPERSONAL.has(inf),
    participles: { present: forms.participePresent, past: pp },
    forms
  };
}

function startsWithVowelSound(word, inf) {
  if (ASPIRATED_H_VERBS.has(inf)) return false;
  return /^[aeiouyhàâäéèêëîïôöùûüœæ]/i.test(word);
}

const REFLEXIVE = ['me', 'te', 'se', 'nous', 'vous', 'se'];

/**
 * Forms of one tense split into [pronoun part, verb part], e.g.
 * ["j'", "ai parlé"], ["qu'ils/elles", "aillent"], ["", "lève-toi"].
 * Missing forms (impersonal verbs) are null.
 */
export function pronounParts(result, tenseId) {
  const list = result.forms[tenseId];
  if (!list) return [];
  const inf = result.infinitive;
  if (tenseId === 'imperatif') {
    return list.map((f, i) => ['', result.pronominal ? `${f}-${['toi', 'nous', 'vous'][i]}` : f]);
  }
  return list.map((form, i) => {
    if (form == null) return null;
    let verb = form;
    if (result.pronominal) {
      const r = REFLEXIVE[i];
      verb = (i === 3 || i === 4 || !startsWithVowelSound(verb, inf)) ? `${r} ${verb}` : `${r[0]}'${verb}`;
    }
    let pro = result.impersonal ? 'il' : PERSONS[i];
    if (i === 0 && !result.pronominal && startsWithVowelSound(verb, inf)) pro = "j'";
    if (tenseId.startsWith('subjonctif')) pro = pro.startsWith('il') ? `qu'${pro}` : `que ${pro}`;
    return [pro, verb];
  });
}

/** Forms with pronouns as plain strings: "j'ai parlé", "que tu ailles". */
export function withPronouns(result, tenseId) {
  return pronounParts(result, tenseId).map((parts) => {
    if (!parts) return null;
    const [pro, verb] = parts;
    if (!pro) return verb;
    return pro.endsWith("'") ? pro + verb : `${pro} ${verb}`;
  });
}

/** Infinitives of all irregular verbs this module knows. */
export const IRREGULAR_VERBS = [...FAMILY.keys()];

/**
 * Every simple form of a verb (no pronouns), for recognising conjugated
 * words in a text. Map of lowercase form -> [{ tense, person }].
 * Person is 0-5, or -1 for participles.
 */
export function allForms(result) {
  const out = new Map();
  const add = (form, tense, person) => {
    if (!form) return;
    const key = form.toLowerCase();
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({ tense, person });
  };
  for (const t of TENSES) {
    if (t.aux) continue;
    const list = result.forms[t.id];
    if (!list) continue;
    list.forEach((f, i) => add(f, t.id, t.id === 'imperatif' ? [1, 3, 4][i] : i));
  }
  const pp = result.participles.past;
  if (pp) {
    let variants;
    if (pp.endsWith('û')) { const b = pp.slice(0, -1); variants = [pp, `${b}ue`, `${b}us`, `${b}ues`]; }
    else if (pp.endsWith('s')) variants = [pp, `${pp}e`, `${pp}es`];
    else variants = [pp, `${pp}e`, `${pp}s`, `${pp}es`];
    for (const f of variants) add(f, 'participePasse', -1);
  }
  if (result.participles.present) add(result.participles.present, 'participePresent', -1);
  return out;
}
