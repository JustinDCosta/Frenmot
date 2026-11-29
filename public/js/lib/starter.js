// The built-in deck of the 300 most frequent French words.

export const STARTER_SIZE = 300;
export const STARTER_TAG = 'common 300';

export function starterRows(json) {
  return (json.words || []).map(([source, target, pos, gender, example, notes]) => ({ source, target, pos, gender, example, notes }));
}

export async function loadStarter() {
  const res = await fetch('data/starter.json');
  if (!res.ok) throw new Error('The word list could not be loaded. Check your connection and try again.');
  return starterRows(await res.json());
}
