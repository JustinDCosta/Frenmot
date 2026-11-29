// Loads verbs.json (about 7,000 infinitives with their group) once.

import { IRREGULAR_VERBS } from './conjugate.js';
import { createLemmatizer } from './lemma.js';
import { fold } from './french.js';

let loading = null;

export function loadVerbs() {
  if (!loading) {
    loading = fetch('verbs.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`verbs.json: HTTP ${r.status}`))))
      .catch((err) => {
        console.warn(err);
        return { verbs: { first_group: [], second_group: [], third_group: [] } };
      })
      .then((json) => {
        const groups = new Map();
        const v = json.verbs || {};
        (v.first_group || []).forEach((x) => groups.set(x, 1));
        (v.second_group || []).forEach((x) => groups.set(x, 2));
        (v.third_group || []).forEach((x) => groups.set(x, 3));
        for (const x of IRREGULAR_VERBS) if (!groups.has(x)) groups.set(x, 3);
        const list = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'fr'));
        const folded = list.map((x) => [fold(x), x]);
        return { groups, list, folded, lemmatizer: createLemmatizer(groups) };
      });
  }
  return loading;
}

/** Infinitives starting with `prefix` (accents ignored), common verbs first. */
export function suggest(data, prefix, limit = 8) {
  const p = fold(prefix).replace(/^(se |s')/, '');
  if (!p) return [];
  const out = [];
  for (const [f, verb] of data.folded) {
    if (f.startsWith(p)) out.push(verb);
  }
  const common = new Set(COMMON_VERBS);
  out.sort((a, b) => (common.has(b) - common.has(a)) || a.length - b.length || a.localeCompare(b, 'fr'));
  return out.slice(0, limit);
}

export const COMMON_VERBS = [
  'être', 'avoir', 'aller', 'faire', 'dire', 'pouvoir', 'vouloir', 'savoir', 'venir', 'voir', 'prendre', 'devoir',
  'mettre', 'parler', 'aimer', 'donner', 'trouver', 'penser', 'passer', 'croire', 'partir', 'sortir', 'tenir',
  'finir', 'choisir', 'manger', 'commencer', 'connaître', 'vivre', 'écrire', 'lire', 'boire', 'ouvrir', 'attendre',
  'entendre', 'répondre', 'comprendre', 'apprendre', 'devenir', 'revenir', 'suivre', 'recevoir', 'courir', 'mourir',
  'naître', 'acheter', 'appeler', 'préférer', 'envoyer', 's’asseoir', 'se lever'
];
