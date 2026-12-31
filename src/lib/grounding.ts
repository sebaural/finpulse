// src/lib/grounding.ts
//
// Checks generated text against the source material it was written from, so an
// invented figure or quote fails the job instead of being published. Pure and
// shared by the Deep-Dive and Pulse quality gates.

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|' +
  'oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY_AFTER_MONTH = new RegExp(`\\b${MONTH}\\.?\\s+$`, 'i');
const MONTH_AFTER_DAY = new RegExp(`^(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`, 'i');
const YEAR = /^(?:19|20)\d{2}$/;
// "10-year Treasury", "20-year-old deal": a term's name or an age, not a reading.
const TERM_AFTER = /^[-\s](?:year|month|day)s?\b/i;

function digitsOf(raw: string): string {
  return raw.replace(/,/g, '').replace(/[.%]+$/, '');
}

/**
 * Multi-digit figures in `text` that `sourceText` never mentions. Single digits,
 * years, calendar days and "10-year"-style terms are ignored.
 */
export function unsupportedFigures(text: string, sourceText: string): string[] {
  const known = new Set([...sourceText.matchAll(/\d[\d.,]*/g)].map((m) => digitsOf(m[0])));
  const found = new Set<string>();
  for (const m of text.matchAll(/\d[\d.,]*%?/g)) {
    const n = digitsOf(m[0]);
    if (n.replace('.', '').length < 2 || YEAR.test(n) || known.has(n)) continue;
    const at = m.index ?? 0;
    const before = text.slice(Math.max(0, at - 12), at);
    const after = text.slice(at + m[0].length, at + m[0].length + 16);
    if (DAY_AFTER_MONTH.test(before) || MONTH_AFTER_DAY.test(after) || TERM_AFTER.test(after)) continue;
    found.add(m[0].replace(/[.,]+$/, ''));
  }
  return [...found];
}

const MIN_QUOTE_WORDS = 4;

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’'"“”]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Quoted passages, ignoring apostrophes (a single quote must open after a non-letter). */
export function quotedPassages(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[“"]([^“”"\n]{3,600})[”"]/g)) out.push(m[1]);
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])[‘'](?=\S)([^\n“”"]{3,600}?)(?<=\S)[’'](?![\p{L}\p{N}])/gu)) {
    out.push(m[1]);
  }
  return out.filter((q) => normalizeForMatch(q).split(' ').length >= MIN_QUOTE_WORDS);
}

/** Quoted passages of 4+ words that don't appear in the source material. */
export function unsupportedQuotes(text: string, sourceText: string): string[] {
  const source = ` ${normalizeForMatch(sourceText)} `;
  return quotedPassages(text).filter((q) => !source.includes(` ${normalizeForMatch(q)} `));
}

const SPEAKER =
  '(?:lawmaker|senator|official|analyst|economist|expert|researcher|resident|spokes(?:person|man|woman)|' +
  'source|insider|trader|investor|executive|diplomat|observer|critic)s?';
// "said one Democratic lawmaker", "a spokesperson for the community said"
const UNNAMED_AFTER = new RegExp(`[’'"”]\\s*,?\\s*(?:said|says|added|argued|noted|explained)\\s+(?:a|an|one|some)\\s+[^.\\n]{0,50}?\\b${SPEAKER}\\b`, 'i');
const UNNAMED_BEFORE = new RegExp(`\\b(?:a|an|one)\\s+[^.\\n]{0,30}?\\b${SPEAKER}\\b[^.\\n]{0,40}?\\b(?:said|says|added|argued|noted|explained)\\b\\s*[,:]\\s*[‘'"“]`, 'i');

/** A quote put in the mouth of someone the text doesn't name, if there is one. */
export function unnamedQuoteAttribution(text: string): string | null {
  return text.match(UNNAMED_AFTER)?.[0] ?? text.match(UNNAMED_BEFORE)?.[0] ?? null;
}
