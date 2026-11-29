// Optional assistant: provider settings, requests, streaming and prompts.
// Requests go straight from the browser to the provider the learner
// configured, with their own key. There is no Frenmot server.

import * as store from './store.js';
import { obfuscate, deobfuscate } from './util.js';

export const PROVIDERS = {
  openai: { name: 'OpenAI', kind: 'openai', base: 'https://api.openai.com/v1', model: 'gpt-6.2-sol', keyUrl: 'https://platform.openai.com/api-keys' },
  anthropic: { name: 'Anthropic', kind: 'anthropic', base: 'https://api.anthropic.com/v1', model: 'claude-opus-5-5', keyUrl: 'https://platform.claude.com/settings/keys' },
  gemini: { name: 'Google Gemini', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-flash-latest', keyUrl: 'https://aistudio.google.com/app/apikey' },
  mistral: { name: 'Mistral', kind: 'openai', base: 'https://api.mistral.ai/v1', model: 'mistral-medium-latest', keyUrl: 'https://console.mistral.ai/api-keys' },
  groq: { name: 'Groq', kind: 'openai', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys' },
  openrouter: { name: 'OpenRouter', kind: 'openai', base: 'https://openrouter.ai/api/v1', model: 'openrouter/auto', keyUrl: 'https://openrouter.ai/keys' },
  custom: { name: 'Other (OpenAI-compatible)', kind: 'openai', base: '', model: '', keyOptional: true, custom: true }
};
export const PROVIDER_IDS = Object.keys(PROVIDERS);

const ANTHROPIC_VERSION = '2026-10-21';
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;
const EFFORT_MODELS = /^claude-(opus|sonnet|haiku|fable|mythos)-5/;

export class AIError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ---------- Settings ----------

export function config(id) {
  const def = PROVIDERS[id];
  if (!def) return null;
  const saved = store.get().settings.ai.providers[id] || {};
  return {
    id,
    def,
    key: deobfuscate(saved.keyEnc || ''),
    model: (saved.model || def.model || '').trim(),
    base: (saved.baseUrl || def.base || '').trim().replace(/\/+$/, '')
  };
}

export function active() {
  const id = store.get().settings.ai.provider;
  const c = id ? config(id) : null;
  if (!c || !c.base || !c.model) return null;
  if (!c.key && !c.def.keyOptional) return null;
  return c;
}

export function ready() { return !!active(); }

export function saveProvider(id, patch) {
  store.update((s) => {
    const cur = s.settings.ai.providers[id] || { keyEnc: '', model: '', baseUrl: '' };
    if ('key' in patch) cur.keyEnc = patch.key ? obfuscate(patch.key.trim()) : '';
    if ('model' in patch) cur.model = String(patch.model || '').trim();
    if ('baseUrl' in patch) cur.baseUrl = String(patch.baseUrl || '').trim();
    s.settings.ai.providers[id] = cur;
  }, 'settings');
}

export function setActive(id) {
  store.update((s) => { s.settings.ai.provider = PROVIDERS[id] ? id : ''; }, 'settings');
}

// ---------- Requests ----------

function mergeTurns(messages) {
  // Providers want alternating user/assistant turns starting with the user.
  const out = [];
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else out.push({ role: m.role, content: String(m.content) });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

function systemOf(messages) {
  return messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
}

function buildRequest(c, messages, { stream, json, effort }) {
  const kind = c.def.kind;
  if (kind === 'anthropic') {
    const body = { model: c.model, max_tokens: stream ? 64000 : 16000, messages: mergeTurns(messages), stream };
    const system = systemOf(messages);
    if (system) body.system = system;
    if (effort && EFFORT_MODELS.test(c.model)) body.output_config = { effort };
    const headers = {
      'content-type': 'application/json',
      'x-api-key': c.key,
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true'
    };
    if (FALLBACK_MODELS.test(c.model)) {
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      body.fallbacks = 'default';
    }
    return { url: `${c.base}/messages`, headers, body };
  }
  if (kind === 'gemini') {
    const body = {
      contents: mergeTurns(messages).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }))
    };
    const system = systemOf(messages);
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    if (json) body.generationConfig = { responseMimeType: 'application/json' };
    const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return { url: `${c.base}/models/${encodeURIComponent(c.model)}:${action}`, headers: { 'content-type': 'application/json', 'x-goog-api-key': c.key }, body };
  }
  const headers = { 'content-type': 'application/json' };
  if (c.key) headers.authorization = `Bearer ${c.key}`;
  const system = systemOf(messages);
  const body = { model: c.model, messages: [...(system ? [{ role: 'system', content: system }] : []), ...mergeTurns(messages)], stream };
  return { url: `${c.base}/chat/completions`, headers, body };
}

async function errorFrom(res, c) {
  let detail = '';
  try {
    const data = await res.json();
    detail = data?.error?.message || data?.message || (Array.isArray(data) && data[0]?.error?.message) || '';
  } catch { /* not JSON */ }
  const name = c.def.name;
  if (res.status === 401 || res.status === 403) return new AIError(`${name} rejected the API key. Check it in Settings.${detail ? ` (${detail})` : ''}`, { status: res.status, code: 'AUTH' });
  if (res.status === 404) return new AIError(`${name} does not offer the model "${c.model}" to this key. Choose another model in Settings.`, { status: 404, code: 'MODEL' });
  if (res.status === 429) return new AIError(`${name} says you have hit a rate limit or used up your quota. Wait a minute or check your plan.`, { status: 429, code: 'RATE' });
  if (res.status >= 500) return new AIError(`${name} had a server error (${res.status}). Try again in a moment.`, { status: res.status });
  return new AIError(detail ? `${name}: ${detail}` : `${name} returned an error (${res.status}).`, { status: res.status });
}

function textOf(kind, data) {
  if (kind === 'anthropic') {
    if (data?.stop_reason === 'refusal') throw new AIError('The model declined to answer this request.', { code: 'REFUSAL' });
    return (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  if (kind === 'gemini') {
    if (data?.promptFeedback?.blockReason) throw new AIError('Google blocked this request.', { code: 'REFUSAL' });
    return (data?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  }
  const content = data?.choices?.[0]?.message?.content;
  return Array.isArray(content) ? content.map((p) => p.text || '').join('') : (content || '');
}

/** Parse a text/event-stream body into { event, data } items. */
export async function* readSse(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += decoder.decode(value, { stream: true });
    buf = buf.replace(/\r\n?/g, '\n');
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = 'message';
      const data = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) yield { event, data: data.join('\n') };
    }
    if (done) break;
  }
}

/** The text added by one stream event, or null. Throws on error events. */
export function deltaOf(kind, { event, data }) {
  if (data === '[DONE]') return null;
  let json;
  try { json = JSON.parse(data); } catch { return null; }
  if (json?.error || event === 'error') throw new AIError(json?.error?.message || 'The stream stopped with an error.');
  if (kind === 'anthropic') {
    if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta') return json.delta.text;
    if (json.type === 'message_delta' && json.delta?.stop_reason === 'refusal') throw new AIError('The model declined to continue this answer.', { code: 'REFUSAL' });
    return null;
  }
  if (kind === 'gemini') {
    return (json?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('') || null;
  }
  return json?.choices?.[0]?.delta?.content || null;
}

/**
 * Send messages ([{ role, content }]) to the active provider.
 * With onDelta(fullText), the answer streams in. Returns the full text.
 */
export async function chat(messages, { signal, onDelta, json = false, effort, provider } = {}) {
  const c = provider || active();
  if (!c) throw new AIError('Connect an assistant provider in Settings first.', { code: 'NO_PROVIDER' });
  const stream = typeof onDelta === 'function';
  const req = buildRequest(c, messages, { stream, json, effort });
  let res;
  try {
    res = await fetch(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(req.body), signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new AIError(c.def.custom
      ? `Could not reach ${c.base}. Check the URL, and that the server allows requests from this site (CORS).`
      : `Could not reach ${c.def.name}. Check your connection.`, { code: 'NETWORK' });
  }
  if (!res.ok) throw await errorFrom(res, c);

  const type = res.headers.get('content-type') || '';
  if (stream && res.body && type.includes('text/event-stream')) {
    let text = '';
    for await (const ev of readSse(res.body)) {
      const d = deltaOf(c.def.kind, ev);
      if (d) { text += d; onDelta(text); }
    }
    return text.trim();
  }
  const data = await res.json();
  const text = textOf(c.def.kind, data).trim();
  if (stream) onDelta(text);
  return text;
}

/** Pull a JSON value out of a model reply, tolerating code fences and chatter. */
export function parseJsonLoose(text) {
  const cleaned = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); } catch { /* look for the first balanced value */ }
  const pairs = [['{', '}'], ['[', ']']]
    .map(([open, close]) => [open, close, cleaned.indexOf(open)])
    .filter(([, , i]) => i >= 0)
    .sort((a, b) => a[2] - b[2]);
  for (const [open, close, start] of pairs) {
    let depth = 0;
    let inStr = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inStr) { if (ch === '\\') i++; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === open) depth++;
      else if (ch === close && --depth === 0) {
        try { return JSON.parse(cleaned.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  throw new AIError('The assistant did not return usable data. Try again.', { code: 'BAD_JSON' });
}

export async function askJson(system, user, opts = {}) {
  const text = await chat([
    { role: 'system', content: `${system}\nReply with JSON only: no prose, no code fences.` },
    { role: 'user', content: user }
  ], { ...opts, json: true, effort: opts.effort || 'low' });
  return parseJsonLoose(text);
}

export async function listModels(id, { key, base } = {}) {
  const c = { ...config(id) };
  if (key != null) c.key = key;
  if (base) c.base = base.replace(/\/+$/, '');
  if (!c.base) throw new AIError('Enter the server URL first.');
  let res;
  try {
    if (c.def.kind === 'anthropic') {
      res = await fetch(`${c.base}/models?limit=100`, { headers: { 'x-api-key': c.key, 'anthropic-version': ANTHROPIC_VERSION, 'anthropic-dangerous-direct-browser-access': 'true' } });
    } else if (c.def.kind === 'gemini') {
      res = await fetch(`${c.base}/models?pageSize=200`, { headers: { 'x-goog-api-key': c.key } });
    } else {
      res = await fetch(`${c.base}/models`, { headers: c.key ? { authorization: `Bearer ${c.key}` } : {} });
    }
  } catch {
    throw new AIError(`Could not reach ${c.def.custom ? c.base : c.def.name}.`, { code: 'NETWORK' });
  }
  if (!res.ok) throw await errorFrom(res, c);
  const data = await res.json();
  let ids;
  if (c.def.kind === 'gemini') {
    ids = (data.models || [])
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''));
  } else {
    ids = (data.data || data.models || []).map((m) => m.id || m.name).filter(Boolean);
  }
  return [...new Set(ids)].sort();
}

export async function testConnection(id) {
  const c = config(id);
  const reply = await chat([{ role: 'user', content: 'Reply with the single word: prêt' }], { provider: c, effort: 'low' });
  return reply.slice(0, 60);
}

// ---------- Prompts ----------

const level = () => store.get().profile.level || 'A2';

/**
 * Details for a French word, optionally as used in `sentence`.
 * Returns { source, target, pos, gender, example, notes, explanation? }.
 */
export async function wordDetails(word, sentence = '') {
  const system = [
    `You help an English speaker learning French at CEFR level ${level()}.`,
    'Given a French word or expression' + (sentence ? ' and the sentence it appears in' : '') + ', return a JSON object with:',
    '"source": the dictionary form in French (infinitive for verbs, masculine singular for adjectives, singular noun without article, the expression as is),',
    '"target": a short English translation, alternatives separated by commas,',
    '"pos": one of noun, verb, adjective, adverb, pronoun, preposition, conjunction, phrase, other,',
    '"gender": "m" or "f" for nouns, otherwise "",',
    `"example": one natural French sentence using it, at about ${level()} level` + (sentence ? ', or the given sentence if it fits' : '') + ',',
    '"notes": one short usage or grammar note in English, or ""' + (sentence ? ',' : ''),
    sentence ? '"explanation": one or two sentences in English on what it means in this sentence and which form it is (tense, person, plural...).' : ''
  ].join('\n');
  const user = sentence ? `Word: ${word}\nSentence: ${sentence}` : `Word: ${word}`;
  const out = await askJson(system, user);
  return typeof out === 'object' && out ? out : {};
}

export async function translate(text) {
  return chat([
    { role: 'system', content: 'Translate the French text into natural English. Reply with the translation only.' },
    { role: 'user', content: text }
  ], { effort: 'low' });
}

export async function summarize(text, onDelta) {
  return chat([
    { role: 'system', content: `Summarize the text for a French learner at level ${level()}. Write 4 to 6 short bullet points in simple French, then the same points in English under the heading "In English". No other commentary.` },
    { role: 'user', content: text.slice(0, 60000) }
  ], { onDelta });
}

export async function askAboutText(question, text, onDelta) {
  return chat([
    { role: 'system', content: `Answer questions about the text below for a French learner at level ${level()}. Use only the text; if it does not contain the answer, say so. Answer in English unless the question is in French, and quote short French passages when they help.\n\nTEXT:\n${text.slice(0, 60000)}` },
    { role: 'user', content: question }
  ], { onDelta });
}

/** Words worth learning from a text: [{ source, target, pos, gender, example, notes }]. */
export async function extractWords(text, max = 15) {
  const system = `List up to ${max} French words or expressions from the text that a learner at level ${level()} should learn next: useful, not beginner basics, not proper nouns. For each give "source" (dictionary form; noun without article), "target" (short English translation), "pos", "gender" ("m"/"f" for nouns, else ""), "example" (the sentence from the text where it appears, trimmed to one sentence) and "notes" ("" or a short note). Return a JSON array.`;
  const out = await askJson(system, text.slice(0, 30000));
  const list = Array.isArray(out) ? out : (Array.isArray(out?.words) ? out.words : []);
  return list.filter((x) => x && typeof x.source === 'string' && x.source.trim());
}

export const TUTOR_MODES = {
  ask: {
    label: 'Ask',
    hint: 'Questions about words, grammar and usage',
    system: () => `You are a French tutor for an English speaker at CEFR level ${level()}. Answer questions about French vocabulary, grammar, pronunciation and usage. Give the answer first, then one or two short French examples with English translations. Keep it short; use a list only for a list of items. No emoji. If the learner writes in French, answer in French they can follow at their level.`,
    starters: ['What is the difference between savoir and connaître?', 'When do I need the subjunctive?', 'How do I say "I miss you" in French?', 'Explain en and y with examples.']
  },
  correct: {
    label: 'Correct my French',
    hint: 'Write in French and get corrections',
    system: () => `You correct French written by an English speaker at CEFR level ${level()}. Reply in two parts. First, the corrected text on its own. Then a list of the changes, one per line, written as: original → correction: reason in a few English words. If the text is already correct, say so and offer at most one more natural phrasing. Keep the learner's meaning and style and change only what is wrong or very unnatural.`,
    starters: ['Hier je suis allé au cinéma avec mes amis et nous avons vu un film très intéressant.', 'Je veux que tu viens à ma fête samedi.', 'Quand j’étais petit, je jouais au foot chaque jours.']
  },
  talk: {
    label: 'Conversation',
    hint: 'Chat in French at your level',
    system: (studying) => `You are a friendly conversation partner who speaks French with a learner at CEFR level ${level()}. Reply only in French suited to that level, in two to four sentences, and end with a question that keeps the conversation going. Put the English meaning in parentheses after any word above their level. If the learner made a mistake, add a last line starting with "Correction :" that gives their sentence corrected.${studying.length ? ` Words the learner is studying, to use when they fit naturally: ${studying.join(', ')}.` : ''}`,
    starters: ['Bonjour ! Tu as passé un bon week-end ?', 'Je voudrais parler de mon travail.', 'On peut parler de cuisine ?']
  }
};
