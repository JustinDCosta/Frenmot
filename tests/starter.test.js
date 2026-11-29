import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { starterRows, STARTER_SIZE } from '../public/js/lib/starter.js';
import { lookupKey } from '../public/js/lib/french.js';
import { normalizeWord, POS } from '../public/js/lib/migrate.js';

const rows = starterRows(JSON.parse(readFileSync(new URL('../public/data/starter.json', import.meta.url), 'utf8')));

test('the starter deck has the advertised size and no duplicates', () => {
  assert.equal(rows.length, STARTER_SIZE);
  const keys = rows.map((r) => lookupKey(r.source));
  assert.equal(new Set(keys).size, rows.length);
});

test('every entry is complete and survives normalization unchanged', () => {
  for (const r of rows) {
    assert.ok(r.source && r.target && r.example, `incomplete: ${r.source}`);
    assert.ok(POS.includes(r.pos), `part of speech for ${r.source}`);
    if (r.pos === 'noun' && r.source !== 'gens') assert.ok(r.gender === 'm' || r.gender === 'f', `gender for ${r.source}`);
    if (r.pos !== 'noun') assert.equal(r.gender, '', `only nouns have a gender: ${r.source}`);
    const w = normalizeWord(r);
    assert.equal(w.source, r.source);
    assert.equal(w.gender, r.gender);
    assert.equal(w.pos, r.pos);
  }
});

test('the deck is in frequency order with the most common words first', () => {
  assert.deepEqual(rows.slice(0, 6).map((r) => r.source), ['de', 'être', 'ne... pas', 'et', 'à', 'avoir']);
});
