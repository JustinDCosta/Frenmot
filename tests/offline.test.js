// Every file the app ships must be in the service worker's offline list,
// or that screen breaks when the app is opened without a connection.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url));

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [relative(root, p).replace(/\\/g, '/')];
  });
}

test('the service worker caches every shipped file', () => {
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const listed = new Set([...sw.matchAll(/^\s*'([^']+)',?$/gm)].map((m) => m[1]));
  const shipped = walk(root).filter((f) => f !== 'sw.js');
  const missing = shipped.filter((f) => !listed.has(f));
  assert.deepEqual(missing, [], `add these to FILES in sw.js: ${missing.join(', ')}`);
  const stale = [...listed].filter((f) => f !== './' && !shipped.includes(f));
  assert.deepEqual(stale, [], `remove these from FILES in sw.js: ${stale.join(', ')}`);
});

test('the cache name follows the app version', () => {
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(sw.includes(`'frenmot-${pkg.version}'`), 'bump CACHE in sw.js when the version changes');
});
