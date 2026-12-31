const EXCERPT_CHARS = 220;

/** Opening prose of an article, without its "INTRODUCTION" label, cut at a word. */
export function excerpt(summary: string, max = EXCERPT_CHARS): string {
  const text = summary
    .replace(/^\s*INTRODUCTION\s*/i, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}
