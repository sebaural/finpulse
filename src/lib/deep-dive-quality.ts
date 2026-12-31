// src/lib/deep-dive-quality.ts
//
// Gate a Deep-Dive must pass before it is saved: complete, about its sources,
// and free of figures or quotes the sources don't contain.

import { storyAnchors } from '@/lib/pulse-quality';
import { unnamedQuoteAttribution, unsupportedFigures, unsupportedQuotes } from '@/lib/grounding';

export interface DeepDiveDraft {
  title: string;
  slug: string;
  summary: string;
  keyPoints: string[];
  region: string;
  tags: string[];
  topic: { name: string; slug: string };
}

export const DEEP_DIVE_HEADERS = [
  'INTRODUCTION',
  'HISTORICAL CONTEXT',
  'PRIMARY STAKEHOLDERS',
  'ECONOMIC IMPLICATIONS',
  'FUTURE PROJECTIONS',
] as const;

const MIN_WORDS = 350;
const MIN_KEY_POINTS = 3;
const MIN_ANCHORS = 6;

// "Fed, Iran and Oil Converge": the signature of an article blending
// unrelated headlines, which a Deep-Dive must not be.
const BLENDED_TITLE = /\b(converge|collide|crosscurrents|reshape[sd]?)\b/i;
const UNNAMED_GROUP =
  /\b(?:analysts|economists|experts|observers|critics|strategists)\s+(?:say|believe|argue|warn|expect|suggest|note)\b/i;

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export function deepDiveIssues(draft: Partial<DeepDiveDraft>, sourceText: string): string[] {
  const issues: string[] = [];
  for (const key of ['title', 'slug', 'summary', 'region'] as const) {
    if (!isText(draft[key])) issues.push(`"${key}" is missing`);
  }
  if (!isText(draft.topic?.name) || !isText(draft.topic?.slug)) issues.push('"topic" is missing');
  const keyPoints = Array.isArray(draft.keyPoints) ? draft.keyPoints.filter(isText) : [];
  if (keyPoints.length < MIN_KEY_POINTS) issues.push(`needs at least ${MIN_KEY_POINTS} key points`);
  if (!Array.isArray(draft.tags) || !draft.tags.some(isText)) issues.push('"tags" is missing');
  if (issues.length) return issues;

  const summary = draft.summary!;
  const all = [draft.title!, summary, ...keyPoints].join('\n');

  const lines = summary.split('\n').map((l) => l.trim());
  const absent = DEEP_DIVE_HEADERS.filter((h) => !lines.some((l) => l.startsWith(h)));
  if (absent.length) issues.push(`missing section(s): ${absent.join(', ')}`);

  const words = summary.split(/\s+/).filter(Boolean).length;
  if (words < MIN_WORDS) issues.push(`only ${words} words (need ${MIN_WORDS})`);

  if (BLENDED_TITLE.test(draft.title!)) {
    issues.push('the title uses converge/collide/reshape/crosscurrents; name the one event instead');
  }

  const anchors = storyAnchors(sourceText);
  const body = summary.toLowerCase();
  const grounded = [...anchors].filter((a) => body.includes(a)).length;
  const needed = Math.min(MIN_ANCHORS, anchors.size);
  if (grounded < needed) issues.push(`names only ${grounded} specifics from the sources (need ${needed})`);

  const figures = unsupportedFigures(all, sourceText);
  if (figures.length) issues.push(`figures not in the sources: ${figures.slice(0, 8).join(', ')}`);

  const quotes = unsupportedQuotes(all, sourceText);
  if (quotes.length) {
    issues.push(`quotes not in the sources: ${quotes.slice(0, 3).map((q) => `"${q.slice(0, 80)}"`).join('; ')}`);
  }
  const unnamed = unnamedQuoteAttribution(all) ?? all.match(UNNAMED_GROUP)?.[0];
  if (unnamed) issues.push(`claim attributed to someone unnamed: "${unnamed.slice(0, 80)}"`);

  return issues;
}
