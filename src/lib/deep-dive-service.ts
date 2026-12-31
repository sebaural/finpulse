// src/lib/deep-dive-service.ts
//
// The daily Deep-Dive: one article a day about one story, written by Claude.
// Replaces the separate geopolitics, markets and tech briefing generators,
// which each blended five often unrelated headlines. Articles are stored in the
// existing table for their section and live at /topics/{topic}/{slug}.

import Anthropic from '@anthropic-ai/sdk';
import { getPrisma } from '@/lib/db';
import { fetchFromFinnhub, fetchFromNewsApi, type ProviderArticle } from '@/lib/news-providers';
import { fetchRssStories, type RawStory } from '@/lib/overview-ingest';
import { PULSE_RSS_FEEDS } from '@/lib/pulse-ingest';
import { NOVELTY_WINDOW_DAYS, type PulseHistoryItem } from '@/lib/pulse-novelty';
import { selectDeepDiveStory, type EventCluster } from '@/lib/deep-dive-select';
import { DEEP_DIVE_KIND, DEEP_DIVE_WHERE } from '@/lib/topics-service';
import { deepDiveIssues, type DeepDiveDraft } from '@/lib/deep-dive-quality';
import {
  buildTopicDirective,
  canonicalizeSlug,
  getTopicChoices,
  parseClaudeJson,
  resolveUniqueSlug,
  upsertTopic,
  type BriefingVertical,
} from '@/lib/summary-pipeline';

const LOG = '[deep-dive]';
const MAX_STORY_AGE_MS = 48 * 60 * 60 * 1000;
const VERTICALS: BriefingVertical[] = ['geopolitics', 'markets', 'tech'];

interface StoredSource extends ProviderArticle {
  kind: typeof DEEP_DIVE_KIND;
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

const NEWSAPI_QUERIES = [
  'geopolitics OR "international relations" OR "foreign policy" OR diplomacy',
  '"stock market" OR "equities" OR "bond market" OR "interest rates" OR "Federal Reserve" OR "earnings"',
  '"artificial intelligence" OR "semiconductor" OR "cloud computing" OR "big tech" OR "software" OR "cybersecurity"',
];

function toRawStory(a: ProviderArticle): RawStory {
  return {
    title: a.title,
    url: a.url,
    source: a.source,
    publishedAt: new Date(a.publishedAt),
    snippet: (a.description ?? '').trim(),
  };
}

/** Every story of the last 48h. A failing provider is reported, not fatal. */
export async function fetchDeepDiveStories(): Promise<{ stories: RawStory[]; errors: string[] }> {
  const newsApiKey = process.env.NEWS_API_KEY;
  const finnhubKey = process.env.FINNHUB_KEY;
  if (!newsApiKey) throw new Error('NEWS_API_KEY environment variable is not set');
  if (!finnhubKey) throw new Error('FINNHUB_KEY environment variable is not set');

  const [rss, ...results] = await Promise.allSettled([
    fetchRssStories(PULSE_RSS_FEEDS, MAX_STORY_AGE_MS, LOG),
    fetchFromFinnhub(finnhubKey).then((r) => r.map(toRawStory)),
    ...NEWSAPI_QUERIES.map((q) => fetchFromNewsApi(newsApiKey, q).then((r) => r.map(toRawStory))),
  ]);

  const stories: RawStory[] = [];
  const errors: string[] = [];
  for (const r of [rss, ...results]) {
    if (r.status === 'fulfilled') stories.push(...r.value);
    else errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
  }
  if (errors.length) console.error(`${LOG} provider errors: ${errors.join('; ')}`);

  const cutoff = Date.now() - MAX_STORY_AGE_MS;
  return { stories: stories.filter((s) => s.publishedAt.getTime() >= cutoff), errors };
}

// ---------------------------------------------------------------------------
// Rows (the three section tables share these columns)
// ---------------------------------------------------------------------------

function findRows(vertical: BriefingVertical, where: object) {
  const prisma = getPrisma();
  const args = {
    where,
    select: { id: true, slug: true, title: true, date: true, sourceArticles: true, createdAt: true },
    orderBy: { createdAt: 'desc' as const },
  };
  switch (vertical) {
    case 'geopolitics':
      return prisma.geopoliticsArticle.findMany(args);
    case 'markets':
      return prisma.marketsArticle.findMany(args);
    case 'tech':
      return prisma.techArticle.findMany(args);
  }
}

/**
 * Recent coverage a new Deep-Dive must not repeat. Today's own rows are left
 * out so a re-run picks the same story again instead of its runner-up.
 */
async function loadHistory(today: string): Promise<PulseHistoryItem[]> {
  const since = new Date(Date.now() - NOVELTY_WINDOW_DAYS * 24 * 3600_000);
  const where = { ...DEEP_DIVE_WHERE, createdAt: { gte: since }, NOT: { date: today } };
  const rows = await Promise.all(
    VERTICALS.map(async (v) => (await findRows(v, where)).map((row) => ({ ...row, vertical: v }))),
  );
  return rows.flat().map((row) => {
    const sources = Array.isArray(row.sourceArticles) ? row.sourceArticles : [];
    const sourceTitle = (sources[0] as { title?: unknown } | undefined)?.title;
    return {
      pulseSlug: row.vertical,
      articleSlug: row.slug,
      title: row.title,
      summary: null,
      topic: null,
      sourceTitle: typeof sourceTitle === 'string' ? sourceTitle : null,
      publishedAt: row.createdAt,
    };
  });
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

const ROLE: Record<BriefingVertical, string> = {
  geopolitics: 'a senior geopolitical analyst writing for institutional investors and policy readers',
  markets: 'a senior macro markets strategist writing for institutional investors',
  tech: 'a senior technology strategist writing for institutional investors and technology leaders',
};

const FOCUS: Record<BriefingVertical, string> = {
  geopolitics: 'the states involved, their aims and constraints, and what the event changes between them',
  markets: 'what moved or could move, through which channel, and who gains or loses',
  tech: 'the companies, technology and rules involved, and what the event changes for the sector',
};

/** Exactly what the model is shown, and what its figures and quotes are checked against. */
export function deepDiveSourceText(stories: RawStory[]): string {
  return stories
    .map(
      (s, i) =>
        `Article ${i + 1}\nTitle: ${s.title.trim()}\nOutlet: ${s.source}\n` +
        `Published: ${s.publishedAt.toISOString()}\nSummary: ${s.snippet || 'N/A'}`,
    )
    .join('\n---\n');
}

export function buildDeepDivePrompt(
  story: EventCluster,
  topicDirective: string,
  rejected: string[] = [],
): string {
  return (
    `Write a Deep-Dive about ONE story. These ${story.stories.length} reports from ${story.outlets} outlets cover it:\n\n` +
    `${deepDiveSourceText(story.stories)}\n\n` +
    `The story is: "${story.lead.title.trim()}". Ignore any report above that turns out to be about something else.\n` +
    `Focus on ${FOCUS[story.vertical]}.\n\n` +
    `ACCURACY RULES:\n` +
    `- Every figure (price, rate, percentage, count, amount) must appear in the reports above. If a\n` +
    `  figure you want isn't there, describe the direction or scale in words. Give no numeric targets.\n` +
    `- Quote only words that appear in the reports, exactly, and only from a named speaker.\n` +
    `- Never attribute a claim to an unnamed group ("analysts say", "experts believe").\n` +
    `- What happened in this story comes only from the reports. If they disagree or leave something\n` +
    `  open, say so.\n` +
    `- HISTORICAL CONTEXT may use well-established public history (years are fine, figures are not).\n` +
    `  Leave out anything you aren't sure of. Don't present old positions or office-holders as current.\n\n` +
    `STRUCTURE of "summary": plain text, no markdown, 500 to 800 words. Put each header below on its own\n` +
    `line, in this order, with a blank line before and after it. Keep a section short if the material is thin;\n` +
    `never pad.\n` +
    `INTRODUCTION: what happened, who did it, where and when, and why it matters.\n` +
    `HISTORICAL CONTEXT: how it came to this.\n` +
    `PRIMARY STAKEHOLDERS: what each main actor wants and what limits them.\n` +
    `ECONOMIC IMPLICATIONS: the concrete channels through which this could reach markets, trade or companies.\n` +
    `FUTURE PROJECTIONS: three short paragraphs starting "BEST CASE:", "BASE CASE:" and "WORST CASE:",\n` +
    `each naming the event or decision that would show it is happening. These are scenarios, so word them\n` +
    `as possibilities.\n\n` +
    `STYLE: clear and specific. Headline: name the actor and the event in under 14 words; don't use\n` +
    `converge, collide, reshape or crosscurrents, and don't join several stories.\n\n` +
    topicDirective +
    (rejected.length
      ? `Your previous draft was rejected. Fix these problems and keep to every rule above:\n` +
        rejected.map((r) => `- ${r}`).join('\n') +
        `\n\n`
      : '') +
    `Respond with the JSON object only, no code fences:\n` +
    `{\n` +
    `  "title": "headline",\n` +
    `  "slug": "4-5 lowercase words joined by hyphens, letters only, naming the story",\n` +
    `  "summary": "the full article",\n` +
    `  "keyPoints": ["4-6 one-sentence takeaways"],\n` +
    `  "region": "main region",\n` +
    `  "tags": ["4-6 people, countries, companies or subjects"],\n` +
    `  "topic": { "name": "topic hub name", "slug": "hub-slug" }\n` +
    `}`
  );
}

const MAX_ATTEMPTS = 2;

/** Writes the article, retrying once with the gate's objections. Throws if it still fails. */
export async function generateDeepDive(story: EventCluster): Promise<DeepDiveDraft> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY environment variable is not set');
  const client = new Anthropic({ apiKey });

  const topicDirective = buildTopicDirective(await getTopicChoices(story.vertical));
  const sourceText = deepDiveSourceText(story.stories);
  let issues: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const response = await client.messages.create({
      model: 'claude-opus-4-6',
      max_tokens: 4000,
      system:
        `You are ${ROLE[story.vertical]}. You explain one event in depth, separate what is reported ` +
        `from what you infer, and never invent facts. You respond with valid JSON only.`,
      messages: [{ role: 'user', content: buildDeepDivePrompt(story, topicDirective, issues) }],
    });
    const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    try {
      const draft = parseClaudeJson<Partial<DeepDiveDraft>>(text);
      issues = deepDiveIssues(draft, sourceText);
      if (!issues.length) return draft as DeepDiveDraft;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      issues = [`the response was not valid JSON (${reason.slice(0, 120)}; stop: ${response.stop_reason})`];
    }
    console.warn(`${LOG} draft ${attempt}/${MAX_ATTEMPTS} rejected: ${issues.join('; ')}`);
  }
  throw new Error(`Deep-Dive on "${story.lead.title}" failed the quality gate: ${issues.join('; ')}`);
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export interface SavedDeepDive {
  id: string;
  vertical: BriefingVertical;
  title: string;
  slug: string;
  url: string;
}

export async function saveDeepDive(
  story: EventCluster,
  draft: DeepDiveDraft,
  today: string,
): Promise<SavedDeepDive> {
  const prisma = getPrisma();

  // A re-run replaces today's Deep-Dive wherever it is stored, keeping its URL
  // slug. Older-style briefings from the same date are never matched.
  const todays = await Promise.all(
    VERTICALS.map(async (v) => ({ v, row: (await findRows(v, { ...DEEP_DIVE_WHERE, date: today }))[0] })),
  );
  const existing = todays.find((t) => t.row);
  const vertical = existing?.v ?? story.vertical;

  // The article's only canonical URL is under its topic, so it can't go without one.
  const topicId = await upsertTopic(draft.topic, vertical);
  if (!topicId) throw new Error(`Could not assign topic "${draft.topic.slug}" to the Deep-Dive`);

  const sources: StoredSource[] = story.stories.map((s) => ({
    title: s.title.trim(),
    url: s.url,
    source: s.source,
    publishedAt: s.publishedAt.toISOString(),
    description: s.snippet || undefined,
    kind: DEEP_DIVE_KIND,
  }));

  const data = {
    title: draft.title.trim(),
    slug: existing?.row.slug ?? (await resolveUniqueSlug(canonicalizeSlug(draft.slug), vertical)),
    summary: draft.summary.trim(),
    keyPoints: draft.keyPoints,
    // JSON round-trip drops undefined descriptions, which Prisma's Json type rejects.
    sourceArticles: JSON.parse(JSON.stringify(sources)),
    region: draft.region,
    tags: draft.tags,
    date: today,
    topicId,
  };

  const include = { topic: { select: { slug: true } } };
  const args = { data, include };
  const id = existing?.row.id;
  const row = await (async () => {
    switch (vertical) {
      case 'geopolitics':
        return id
          ? prisma.geopoliticsArticle.update({ where: { id }, ...args })
          : prisma.geopoliticsArticle.create(args);
      case 'markets':
        return id
          ? prisma.marketsArticle.update({ where: { id }, ...args })
          : prisma.marketsArticle.create(args);
      case 'tech':
        return id
          ? prisma.techArticle.update({ where: { id }, ...args })
          : prisma.techArticle.create(args);
    }
  })();

  return {
    id: row.id,
    vertical,
    title: row.title,
    slug: row.slug,
    url: `/topics/${row.topic!.slug}/${row.slug}`,
  };
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

export type DeepDiveResult =
  | { published: true; article: SavedDeepDive }
  | { published: false; reason: string };

/** Picks today's story, or explains why there isn't one. Throws if no news could be loaded. */
export async function pickTodaysStory(today: string): Promise<EventCluster | null> {
  const [{ stories, errors }, history] = await Promise.all([fetchDeepDiveStories(), loadHistory(today)]);
  if (!stories.length) throw new Error(`No stories fetched. Provider errors: ${errors.join('; ') || 'none'}`);
  return selectDeepDiveStory(stories, history);
}

/** Cron entry point: at most one Deep-Dive a day. */
export async function runDailyDeepDive(): Promise<DeepDiveResult> {
  const today = new Date().toISOString().split('T')[0];
  const story = await pickTodaysStory(today);
  if (!story) {
    console.log(`${LOG} no story covered by several outlets that is new; publishing nothing today`);
    return { published: false, reason: 'no new story covered by several outlets' };
  }
  console.log(`${LOG} writing ${story.vertical} story from ${story.outlets} outlets: "${story.lead.title}"`);
  const article = await saveDeepDive(story, await generateDeepDive(story), today);
  console.log(`${LOG} published ${article.url}`);
  return { published: true, article };
}
