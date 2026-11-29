// The assistant layer against a local stub server. No real provider or key
// is involved; the stub speaks each provider's wire format.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chat, parseJsonLoose, PROVIDERS, AIError } from '../public/js/lib/ai.js';
import { renderMarkdown } from '../public/js/lib/markdown.js';

let server;
let base;
let last = null;

const sse = (res, events, eol = '\n') => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [event, data] of events) {
    res.write(`${event ? `event: ${event}${eol}` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}${eol}${eol}`);
  }
  res.end();
};
const json = (res, status, data) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
};

function route(req, res, body) {
  last = { url: req.url, headers: req.headers, body };
  const path = req.url.split('?')[0];
  if (path === '/openai/chat/completions') {
    if (!body.stream) return json(res, 200, { choices: [{ message: { content: 'Bonjour !' } }] });
    return sse(res, [
      [null, { choices: [{ delta: { role: 'assistant' } }] }],
      [null, { choices: [{ delta: { content: 'Bon' } }] }],
      [null, { choices: [{ delta: { content: 'jour !' } }] }],
      [null, '[DONE]']
    ]);
  }
  if (path === '/anthropic/messages') {
    if (body.model === 'refuses') return json(res, 200, { content: [], stop_reason: 'refusal' });
    if (!body.stream) return json(res, 200, { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Bonjour !' }], stop_reason: 'end_turn' });
    return sse(res, [
      ['message_start', { type: 'message_start', message: { id: 'msg_1' } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hidden' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Bon' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'jour !' } }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
      ['message_stop', { type: 'message_stop' }]
    ], '\r\n');
  }
  if (path.startsWith('/gemini/models/test-model:streamGenerateContent')) {
    return sse(res, [
      [null, { candidates: [{ content: { parts: [{ text: 'thinking...', thought: true }] } }] }],
      [null, { candidates: [{ content: { parts: [{ text: 'Bon' }] } }] }],
      [null, { candidates: [{ content: { parts: [{ text: 'jour !' }] } }] }]
    ]);
  }
  if (path.startsWith('/gemini/models/test-model:generateContent')) {
    return json(res, 200, { candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] });
  }
  if (path === '/bad/chat/completions') return json(res, 401, { error: { message: 'Invalid key' } });
  if (path === '/missing/chat/completions') return json(res, 404, { error: { message: 'No such model' } });
  if (path === '/busy/chat/completions') return json(res, 429, { error: { message: 'Slow down' } });
  return json(res, 500, {});
}

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => route(req, res, body ? JSON.parse(body) : {}));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const provider = (id, path, model = 'test-model') => ({ id, def: PROVIDERS[id], key: 'test-key', model, base: `${base}/${path}` });
const conversation = [
  { role: 'system', content: 'Be brief.' },
  { role: 'assistant', content: 'stray first turn' },
  { role: 'user', content: 'Salut' },
  { role: 'user', content: 'ça va ?' }
];

test('OpenAI-style streaming and plain replies', async () => {
  const seen = [];
  const text = await chat(conversation, { provider: provider('openai', 'openai'), onDelta: (t) => seen.push(t) });
  assert.equal(text, 'Bonjour !');
  assert.deepEqual(seen, ['Bon', 'Bonjour !']);
  assert.equal(last.headers.authorization, 'Bearer test-key');
  assert.equal(last.body.messages[0].role, 'system');
  assert.equal(last.body.messages[1].role, 'user', 'leading assistant turns are dropped');
  assert.equal(last.body.messages[1].content, 'Salut\n\nça va ?', 'consecutive user turns are merged');
  assert.equal('temperature' in last.body, false);
  assert.equal(await chat(conversation, { provider: provider('groq', 'openai') }), 'Bonjour !');
});

test('Anthropic streaming ignores thinking and sends the browser headers', async () => {
  const seen = [];
  const text = await chat(conversation, { provider: provider('anthropic', 'anthropic', 'claude-opus-5-5'), onDelta: (t) => seen.push(t) });
  assert.equal(text, 'Bonjour !');
  assert.deepEqual(seen, ['Bon', 'Bonjour !']);
  assert.equal(last.headers['x-api-key'], 'test-key');
  assert.equal(last.headers['anthropic-version'], '2026-10-21');
  assert.equal(last.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(last.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
  assert.equal(last.body.fallbacks, 'default');
  assert.equal(last.body.system, 'Be brief.');
  assert.equal(last.body.messages[0].role, 'user');
  assert.equal('temperature' in last.body, false);
});

test('Anthropic plain replies, effort and refusals', async () => {
  const text = await chat([{ role: 'user', content: 'x' }], { provider: provider('anthropic', 'anthropic', 'claude-haiku-5-5'), effort: 'low' });
  assert.equal(text, 'Bonjour !');
  assert.deepEqual(last.body.output_config, { effort: 'low' });
  assert.equal(last.headers['anthropic-beta'], undefined, 'no fallback header for models without server-side fallback');
  await assert.rejects(chat([{ role: 'user', content: 'x' }], { provider: provider('anthropic', 'anthropic', 'refuses') }), (e) => e instanceof AIError && e.code === 'REFUSAL');
});

test('Gemini streaming drops thought parts; JSON mode sets the MIME type', async () => {
  const text = await chat(conversation, { provider: provider('gemini', 'gemini'), onDelta: () => {} });
  assert.equal(text, 'Bonjour !');
  assert.equal(last.headers['x-goog-api-key'], 'test-key');
  assert.equal(last.url.includes('key='), false, 'the key is not put in the URL');
  assert.deepEqual(last.body.systemInstruction, { parts: [{ text: 'Be brief.' }] });
  assert.equal(last.body.contents[0].role, 'user');
  await chat([{ role: 'user', content: 'x' }], { provider: provider('gemini', 'gemini'), json: true });
  assert.equal(last.body.generationConfig.responseMimeType, 'application/json');
});

test('HTTP errors become readable messages', async () => {
  await assert.rejects(chat(conversation, { provider: provider('openai', 'bad') }), (e) => e.code === 'AUTH' && /rejected the API key/.test(e.message));
  await assert.rejects(chat(conversation, { provider: provider('openai', 'missing') }), (e) => e.code === 'MODEL' && e.message.includes('test-model'));
  await assert.rejects(chat(conversation, { provider: provider('openai', 'busy') }), (e) => e.code === 'RATE');
  await assert.rejects(chat(conversation, { provider: { ...provider('custom', 'x'), base: 'http://127.0.0.1:1' } }), (e) => e.code === 'NETWORK');
  await assert.rejects(chat(conversation, {}), (e) => e.code === 'NO_PROVIDER' || e instanceof TypeError);
});

test('loose JSON parsing', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonLoose('Here you go: [{"s": "x}"}] Hope it helps'), [{ s: 'x}' }]);
  assert.deepEqual(parseJsonLoose('{"nested": {"b": [1, 2]}} trailing'), { nested: { b: [1, 2] } });
  assert.throws(() => parseJsonLoose('no data here'), (e) => e.code === 'BAD_JSON');
});

test('markdown rendering escapes HTML', () => {
  const html = renderMarkdown('**Bonjour** <script>alert(1)</script>\n\n- un\n- deux\n\n`code` et *italique*');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<strong>Bonjour</strong>'));
  assert.ok(html.includes('<ul><li>un</li><li>deux</li></ul>'));
  assert.ok(html.includes('<code>code</code>'));
  assert.ok(html.includes('<em>italique</em>'));
});
