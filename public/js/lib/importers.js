// Parse word lists people paste or upload, and export the collection.
// Accepts JSON (Frenmot exports, backups, plain arrays), CSV/TSV with or
// without a header row (Anki "Notes in plain text" included), and simple
// lines such as "maison = house" or "manger | to eat | verb".

import { normalizeGender, normalizePos, normalizeTags, legacyCard } from './migrate.js';
import { statusOf } from './srs.js';

const HEADERS = {
  source: ['word', 'french', 'français', 'francais', 'front', 'term', 'mot', 'source', 'fr', 'expression'],
  target: ['translation', 'english', 'anglais', 'back', 'meaning', 'definition', 'target', 'en', 'traduction'],
  notes: ['notes', 'note', 'extra', 'comment', 'comments'],
  example: ['example', 'sentence', 'exemple', 'phrase', 'context'],
  gender: ['gender', 'genre'],
  pos: ['pos', 'part of speech', 'part_of_speech', 'type', 'nature', 'category'],
  tags: ['tags', 'tag', 'labels', 'label']
};

function headerField(cell) {
  const v = String(cell).trim().toLowerCase();
  for (const [field, names] of Object.entries(HEADERS)) if (names.includes(v)) return field;
  return null;
}

function stripHtml(s, multiline = false) {
  const text = String(s ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  if (!multiline) return text.replace(/\s+/g, ' ').trim();
  return text.split(/\r?\n/).map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
}

/** RFC 4180 CSV parsing with a chosen delimiter. */
export function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Gender implied by a leading article ("la maison"). */
export function impliedGender(source) {
  const m = String(source).trim().toLowerCase().match(/^(le|un|la|une)\s+\S/);
  if (!m) return '';
  return m[1] === 'le' || m[1] === 'un' ? 'm' : 'f';
}

function finish(row, keepProgress) {
  const source = stripHtml(row.source);
  if (!source) return null;
  const out = {
    source,
    target: stripHtml(row.target),
    notes: stripHtml(row.notes, true),
    example: stripHtml(row.example, true),
    pos: normalizePos(row.pos),
    gender: normalizeGender(row.gender),
    tags: normalizeTags(row.tags)
  };
  if (!out.gender) {
    const g = impliedGender(source);
    if (g) { out.gender = g; if (!out.pos) out.pos = 'noun'; }
  }
  if (keepProgress && row.card && typeof row.card === 'object') out.card = row.card;
  if (typeof row.lang === 'string') out.lang = row.lang;
  return out;
}

function fromObject(o) {
  if (!o || typeof o !== 'object') return null;
  return {
    source: o.source ?? o.word ?? o.french ?? o.front ?? o.fr ?? o.term,
    target: o.target ?? o.translation ?? o.english ?? o.back ?? o.en ?? o.meaning,
    notes: [o.notes, o.definition, o.conjugation].filter((x) => typeof x === 'string' && x.trim()).join('\n'),
    example: o.example ?? (Array.isArray(o.examples) ? o.examples[0] : ''),
    pos: o.pos ?? o.partOfSpeech,
    gender: o.gender,
    tags: o.tags,
    // Exports from the first version stored progress as `srs`.
    card: o.card ?? (o.srs && typeof o.srs === 'object' ? legacyCard(o.srs) : undefined),
    lang: o.lang
  };
}

function parseJson(text) {
  const data = JSON.parse(text);
  let list = null;
  if (Array.isArray(data)) list = data;
  else if (data?.app === 'frenmot' && Array.isArray(data.state?.words)) list = data.state.words;
  else if (data?.app === 'frenmot' && Array.isArray(data.backup?.state?.words)) list = data.backup.state.words;
  else if (Array.isArray(data?.words)) list = data.words;
  else if (Array.isArray(data?.vocab)) list = data.vocab;
  if (!list) throw new Error('No word list found in this JSON.');
  return list.map(fromObject).filter(Boolean);
}

// Separators for one-word-per-line lists, strongest first. Dashes only
// count with spaces around them, so "peut-être" stays one word.
const LINE_SEPARATORS = [/\t/, /\s*\|\s*/, /\s+=\s+|=/, /\s+[-–—]\s+/, /\s*:\s+/, /\s*;\s*/, /\s*,\s*/];

function splitLine(line) {
  for (const sep of LINE_SEPARATORS) {
    if (!sep.test(line)) continue;
    if (sep.source === '\\t' || sep.source.includes('\\|')) return line.split(sep);
    const m = line.match(sep);
    return [line.slice(0, m.index), line.slice(m.index + m[0].length)];
  }
  return [line];
}

function rowsToWords(rows, header) {
  if (header) {
    const fields = rows[0].map(headerField);
    return rows.slice(1).map((r) => {
      const o = {};
      fields.forEach((f, i) => { if (f && r[i] != null) o[f] = (o[f] ? `${o[f]} ` : '') + r[i]; });
      return o;
    });
  }
  return rows.map((r) => ({ source: r[0], target: r[1], notes: r[2], tags: r[3] }));
}

/**
 * Parse pasted or uploaded text into partial words.
 * Returns { words, format }.
 */
export function parseWordList(text, { keepProgress = true } = {}) {
  const raw = String(text ?? '').replace(/^﻿/, '').trim();
  if (!raw) return { words: [], format: 'empty' };

  if (raw[0] === '[' || raw[0] === '{') {
    try {
      return { words: parseJson(raw).map((r) => finish(r, keepProgress)).filter(Boolean), format: 'json' };
    } catch { /* fall back to text formats */ }
  }

  // Anki writes settings lines like "#separator:tab" before the notes.
  const lines = raw.split(/\r?\n/).filter((l) => !/^#[a-z ]+:/i.test(l));
  const body = lines.join('\n');
  const first = lines.find((l) => l.trim()) || '';

  for (const [delim, format] of [['\t', 'tsv'], [';', 'csv'], [',', 'csv']]) {
    if (!first.includes(delim)) continue;
    const rows = parseCsv(body, delim);
    const header = rows.length > 1 && rows[0].some((c) => headerField(c) === 'source');
    if (delim === '\t' || header) {
      return { words: rowsToWords(rows, header).map((r) => finish(r, false)).filter(Boolean), format };
    }
  }

  const words = lines
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [source, target, notes] = splitLine(l).map((p) => p.trim());
      return finish({ source, target, notes }, false);
    })
    .filter(Boolean);
  return { words, format: 'lines' };
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const STATUS = { new: 'new', learning: 'learning', review: 'reviewing', known: 'known' };

/** CSV with a header row; opens in spreadsheets and imports into Anki. */
export function toCsv(words) {
  const head = ['word', 'translation', 'gender', 'part_of_speech', 'example', 'notes', 'tags', 'status', 'next_review'];
  const lines = [head.join(',')];
  for (const w of words) {
    const status = statusOf(w.card);
    const next = status === 'new' ? '' : new Date(w.card.due).toISOString().slice(0, 10);
    lines.push([w.source, w.target, w.gender, w.pos, w.example, w.notes, w.tags.join(';'), STATUS[status], next].map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
