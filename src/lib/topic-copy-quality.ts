// Substance gate for the RunPod-generated /topics article copy.
//
// checkTopicCopyDistinct (summary-pipeline.ts) only proves the copy differs
// from the daily briefing. Llama 8B passes it easily with ~400 words of vague,
// repetitive prose ("The semiconductor industry's ability to withstand… will be
// critical…") and invented facts, and that is exactly the thin text Google
// leaves as "Crawled – currently not indexed". This gate rejects it so the
// QStash job retries instead of publishing.

import { storyAnchors } from './pulse-quality';

/** Distinct names/numbers from the source that the summary must reuse. */
export const MIN_GROUNDED_ANCHORS = 6;
/** Max sentences allowed to open with the same three words. */
export const MAX_SAME_OPENER = 2;
/** Max times the topic name itself may appear in the summary. */
export const MAX_TOPIC_NAME_MENTIONS = 3;

const FILLER: RegExp[] = [
  /\bwill be (?:closely )?watched\b/i,
  /\bwill be (?:critical|crucial|key)\b/i,
  /\bability to (?:withstand|navigate|adapt)\b/i,
  /\bcomplex landscape\b/i,
  /\bnavigating a complex\b/i,
  /\bremains to be seen\b/i,
  /\bin the coming (?:weeks|months)\b/i,
];

/** True if the text contains one of the stock filler phrases the gate rejects. */
export function hasFiller(text: string): boolean {
  return FILLER.some((re) => re.test(text));
}

export interface TopicCopyText {
  topicTitle: string;
  topicSummary: string;
  topicKeyPoints: string[];
}

export interface SubstanceReport {
  ok: boolean;
  issues: string[];
  groundedAnchors: number;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function digitsOf(token: string): string {
  return token.replace(/[^\d.]/g, '').replace(/\.+$/, '');
}

const YEAR = /^(?:19|20)\d\d$/;
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|' +
  'sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
// "November 26" / "26 November": a calendar day, judged by the date rule, not as a figure.
const DAY_AFTER_MONTH = new RegExp(`${MONTH}\\.?\\s*$`, 'i');
const MONTH_AFTER_DAY = new RegExp(`^(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`, 'i');

/**
 * `sourceText` is everything the model was given: the daily title, summary,
 * key points and the earlier-briefings block.
 */
export function checkTopicCopySubstance(
  copy: TopicCopyText,
  sourceText: string,
  topicName: string,
): SubstanceReport {
  const issues: string[] = [];
  const summary = copy.topicSummary;
  const allText = [copy.topicTitle, summary, ...copy.topicKeyPoints].join('\n');
  const summaryLower = summary.toLowerCase();

  // 1. Grounding: the summary must reuse concrete names/figures from the input.
  const anchors = storyAnchors(sourceText);
  let grounded = 0;
  for (const a of anchors) {
    if (new RegExp(`(?:^|[^a-z0-9])${escapeRe(a)}(?:$|[^a-z0-9])`).test(summaryLower)) grounded++;
  }
  const needed = Math.min(MIN_GROUNDED_ANCHORS, anchors.size);
  if (grounded < needed) {
    issues.push(`names only ${grounded} specifics from the input (need ${needed})`);
  }

  // 2. Invented figures: every multi-digit number must come from the input.
  const sourceNumbers = new Set(
    [...sourceText.matchAll(/\d[\d.,]*/g)].map((m) => digitsOf(m[0].replace(/,/g, ''))),
  );
  const invented = new Set<string>();
  for (const m of allText.matchAll(/\d[\d.,]*%?/g)) {
    const n = digitsOf(m[0].replace(/,/g, ''));
    if (n.replace('.', '').length < 2 || YEAR.test(n)) continue;
    const at = m.index ?? 0;
    const before = allText.slice(Math.max(0, at - 12), at);
    const after = allText.slice(at + m[0].length, at + m[0].length + 16);
    if (DAY_AFTER_MONTH.test(before) || MONTH_AFTER_DAY.test(after)) continue;
    if (!sourceNumbers.has(n)) invented.add(m[0].replace(/[.,]+$/, ''));
  }
  if (invented.size) issues.push(`numbers not in the input: ${[...invented].slice(0, 4).join(', ')}`);

  // 3. Repetitive sentence openers ("The industry's ability… The industry's response…").
  const openers = new Map<string, number>();
  for (const sentence of summary.split(/(?<=[.!?])\s+/)) {
    const w = sentence.toLowerCase().match(/[a-z0-9'’]+/g) ?? [];
    if (w.length < 6) continue;
    const key = w.slice(0, 3).join(' ');
    openers.set(key, (openers.get(key) ?? 0) + 1);
  }
  for (const [key, n] of openers) {
    if (n > MAX_SAME_OPENER) issues.push(`${n} sentences open with "${key}"`);
  }

  // 4. Leaning on the topic name instead of saying something.
  const name = topicName.trim();
  if (name) {
    const mentions = (summary.match(new RegExp(escapeRe(name), 'gi')) ?? []).length;
    if (mentions > MAX_TOPIC_NAME_MENTIONS) issues.push(`repeats "${name}" ${mentions} times`);
  }

  // 5. Stock filler.
  for (const re of FILLER) {
    const hit = allText.match(re);
    if (hit) issues.push(`filler: "${hit[0]}"`);
  }

  return { ok: issues.length === 0, issues, groundedAnchors: grounded };
}
