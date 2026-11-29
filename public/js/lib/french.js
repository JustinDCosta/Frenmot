// French text helpers: normalization, articles, answer checking and a
// tokenizer for the reader. Pure functions.

const APOS = /[’‘ʼ`´]/g;

export function normApos(s) {
  return String(s ?? '').replace(APOS, "'");
}

/** Lowercase, apostrophes unified, accents removed, ligatures expanded. */
export function fold(s) {
  return normApos(s)
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lowercase and tidy but keep accents. */
export function tidy(s) {
  return normApos(s)
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const EDGE_PUNCT = /^[\s"«»“”.,;:!?¿¡()[\]{}…–—-]+|[\s"«»“”.,;:!?¿¡()[\]{}…–—-]+$/g;

function bare(s, keepAccents) {
  const t = keepAccents ? tidy(s) : fold(s);
  return t.replace(EDGE_PUNCT, '').replace(/\s*-\s*/g, '-').replace(/[.,;:!?]/g, '').trim();
}

// Words where h is aspirated: no elision, so "le héros", not "l'héros".
const ASPIRATED_H = new Set([
  'hache', 'haie', 'haillon', 'haine', 'hair', 'hall', 'halle', 'halte', 'hamac', 'hamburger', 'hameau', 'hamster',
  'hanche', 'handicap', 'hangar', 'hanneton', 'hanter', 'happer', 'harceler', 'hardi', 'hareng', 'haricot', 'harnais',
  'harpe', 'hasard', 'hate', 'hausse', 'haut', 'hauteur', 'havre', 'heros', 'herisson', 'hernie', 'heron', 'hetre',
  'hibou', 'hierarchie', 'hippie', 'hisser', 'hobby', 'hockey', 'hollande', 'homard', 'hongrie', 'honte', 'hoquet',
  'hors', 'hotte', 'houblon', 'houle', 'housse', 'houx', 'hublot', 'huer', 'huit', 'huitieme', 'hurler', 'hutte'
]);

export function startsWithVowelSound(word) {
  const w = fold(word);
  if (!w) return false;
  if (/^[aeiou]/.test(w)) return true;
  if (w[0] === 'h') return !ASPIRATED_H.has(w.split(/[\s-]/)[0]);
  return false;
}

/** Definite article for a noun: "le ", "la ", "l'" (or indefinite with definite: false). */
export function article(word, gender, { definite = true } = {}) {
  if (gender !== 'm' && gender !== 'f') return '';
  if (!definite) return gender === 'm' ? 'un ' : 'une ';
  if (startsWithVowelSound(word)) return "l'";
  return gender === 'm' ? 'le ' : 'la ';
}

/** The headword as shown on cards: nouns get their article. */
export function displayWord(word) {
  if (!word) return '';
  if (word.lang && word.lang !== 'fr') return word.source;
  if ((word.pos === 'noun' || !word.pos) && (word.gender === 'm' || word.gender === 'f') && !hasArticle(word.source)) {
    return article(word.source, word.gender) + word.source;
  }
  return word.source;
}

// Articles must be followed by a space ("le chat"), except elided l' ("l'eau"),
// so words like "lever" or "unité" are left alone.
const FR_ARTICLE = /^(?:(?:le|la|les|un|une|des|du|de la)\s+|(?:de\s+)?l')/i;
const EN_ARTICLE = /^(the|a|an)\s+/i;

export function hasArticle(s) {
  return /^(?:(?:le|la|les|un|une)\s|l')/i.test(normApos(s).trim());
}

/** Key used to match words regardless of case, articles and ligatures.
 *  Accents are kept: sur and sûr, ou and où are different words. */
export function lookupKey(s) {
  return tidy(s).replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(FR_ARTICLE, '').replace(EDGE_PUNCT, '').trim();
}

/** Split "to go, to leave / walk (away)" into accepted answers. */
export function alternatives(expected, lang = 'en') {
  const parts = normApos(expected)
    .split(/\s*[;,/]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = new Set();
  for (const part of parts) {
    for (const v of expandOptional(part)) {
      out.add(v);
      if (lang === 'en') {
        out.add(v.replace(/^to\s+/i, ''));
        out.add(v.replace(EN_ARTICLE, ''));
      } else {
        out.add(v.replace(FR_ARTICLE, ''));
        out.add(v.replace(/^(se |s')/i, ''));
      }
    }
  }
  return [...out].map((v) => v.trim()).filter(Boolean);
}

/** "(to) go (away)" -> ["to go away", "go away", "to go", "go"] */
function expandOptional(s) {
  const m = s.match(/\(([^()]*)\)/);
  if (!m) return [s.replace(/\s+/g, ' ').trim()];
  const withIt = s.replace(m[0], m[1]);
  const without = s.replace(m[0], ' ');
  return [...expandOptional(withIt), ...expandOptional(without)];
}

function stripArticles(s, lang) {
  const t = normApos(s).trim();
  return lang === 'en' ? t.replace(/^to\s+/i, '').replace(EN_ARTICLE, '') : t.replace(FR_ARTICLE, '');
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Compare a typed answer with the expected one.
 * Returns { ok, exact, accents, typo, empty, expected }:
 *   accents  right letters, wrong or missing accents
 *   typo     one letter off on an answer of 6+ letters
 * With strictAccents, an accent-only mistake is not ok.
 */
export function checkAnswer(input, expected, { lang = 'en', strictAccents = false, allowTypos = true } = {}) {
  const raw = String(input ?? '').trim();
  const best = String(expected ?? '').split(/\s*[;,/]\s*/)[0] || String(expected ?? '');
  if (!raw) return { ok: false, empty: true, expected: best };
  const alts = alternatives(expected, lang);
  const inExact = bare(raw, true);
  const inExactNoArt = bare(stripArticles(raw, lang), true);
  const inFold = bare(raw, false);
  const inFoldNoArt = bare(stripArticles(raw, lang), false);

  for (const alt of alts) {
    const a = bare(alt, true);
    if (a === inExact || a === inExactNoArt) return { ok: true, exact: true, expected: alt };
  }
  for (const alt of alts) {
    const a = bare(alt, false);
    if (a === inFold || a === inFoldNoArt) return { ok: !strictAccents, accents: true, expected: alt };
  }
  if (allowTypos) {
    for (const alt of alts) {
      const a = bare(alt, false);
      if (a.length >= 6 && (levenshtein(inFold, a) <= 1 || levenshtein(inFoldNoArt, a) <= 1)) {
        return { ok: true, typo: true, expected: alt };
      }
    }
  }
  return { ok: false, expected: best };
}

// ---------- Tokenizer ----------

const WORD = /[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu;
const ELIDED = /^(l|d|j|m|n|s|t|c|ç|qu|jusqu|lorsqu|puisqu|quoiqu|presqu)['’](?=[\p{L}])/iu;
const KEEP_WHOLE = new Set(["aujourd'hui", "c'est-à-dire", "quelqu'un", "quelqu'une", "prud'homme", "presqu'île", "entr'acte"]);

/**
 * Split text into tokens: { w: true, text } for words, { w: false, text }
 * for everything between them. Elided articles and pronouns (l', qu', j')
 * become their own word tokens.
 */
export function tokenize(text) {
  const out = [];
  let last = 0;
  for (const m of String(text).matchAll(WORD)) {
    if (m.index > last) out.push({ w: false, text: text.slice(last, m.index) });
    let word = m[0];
    if (!KEEP_WHOLE.has(normApos(word).toLowerCase())) {
      let e;
      while ((e = word.match(ELIDED))) {
        out.push({ w: true, text: word.slice(0, e[0].length), elided: true });
        word = word.slice(e[0].length);
      }
    }
    if (word) out.push({ w: true, text: word });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ w: false, text: text.slice(last) });
  return out;
}

/** Paragraphs: blank lines separate paragraphs; single newlines inside a
 *  paragraph are treated as spaces (PDF line breaks). */
export function paragraphs(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
}

/** The sentence around token index `i` in a token list. */
export function sentenceAt(tokens, i) {
  const isEnd = (t) => !t.w && /[.!?…]/.test(t.text);
  let a = i;
  while (a > 0 && !isEnd(tokens[a - 1])) a--;
  let b = i;
  while (b < tokens.length - 1 && !isEnd(tokens[b])) b++;
  const end = tokens[b] && !tokens[b].w ? tokens[b].text.match(/^[^.!?…]*[.!?…]+/)?.[0] ?? '' : '';
  const body = tokens.slice(a, b).map((t) => t.text).join('') + (tokens[b]?.w ? tokens[b].text : end);
  return body.replace(/\s+/g, ' ').trim();
}

export function countWords(text) {
  return (String(text).match(WORD) || []).length;
}

/** Find `word` (or one of `forms`) in a sentence; returns [start, end] or null. */
export function findInSentence(sentence, forms) {
  const tokens = tokenize(sentence);
  const wanted = new Set(forms.map((f) => fold(f)).filter(Boolean));
  let pos = 0;
  for (const t of tokens) {
    if (t.w && wanted.has(fold(t.text))) return [pos, pos + t.text.length];
    pos += t.text.length;
  }
  return null;
}
