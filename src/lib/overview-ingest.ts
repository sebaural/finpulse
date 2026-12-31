import Parser from 'rss-parser';
import type { OverviewCategorySlug } from './overview-categories';

const parser = new Parser();

export interface NewsFeedDescriptor {
  url: string;
  // Set only for feeds dedicated to one region (e.g. an outlet's per-region
  // World section feed) — general "World" feeds leave this undefined and rely
  // on downstream keyword filtering + LLM classification instead.
  regionHint?: OverviewCategorySlug;
}

const NEWS_FEEDS: NewsFeedDescriptor[] = [
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml' },
  { url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html' },
  { url: 'https://www.economist.com/latest/rss.xml' },
  { url: 'https://www.theguardian.com/world/rss' },
  { url: 'https://feeds.npr.org/1001/rss.xml' },
  // Dedicated per-region feeds so every OVERVIEW_CATEGORY_SLUGS region has
  // reliable daily raw material, instead of depending on a general "World"
  // editor happening to feature it that day. CNN is absent: its edition_*
  // regional feeds (and edition.rss itself) stopped updating in 2022–23.
  // BBC
  { url: 'https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml', regionHint: 'us' },
  { url: 'https://feeds.bbci.co.uk/news/world/asia/rss.xml', regionHint: 'east-asia' },
  { url: 'https://feeds.bbci.co.uk/news/world/middle_east/rss.xml', regionHint: 'middle-east' },
  { url: 'https://feeds.bbci.co.uk/news/world/europe/rss.xml', regionHint: 'europe' },
  { url: 'https://feeds.bbci.co.uk/news/world/africa/rss.xml', regionHint: 'africa' },
  // New York Times
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/US.xml', regionHint: 'us' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/AsiaPacific.xml', regionHint: 'east-asia' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/MiddleEast.xml', regionHint: 'middle-east' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Europe.xml', regionHint: 'europe' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Africa.xml', regionHint: 'africa' },
  // The Guardian
  { url: 'https://www.theguardian.com/us-news/rss', regionHint: 'us' },
  { url: 'https://www.theguardian.com/world/asia-pacific/rss', regionHint: 'east-asia' },
  { url: 'https://www.theguardian.com/world/middleeast/rss', regionHint: 'middle-east' },
  { url: 'https://www.theguardian.com/world/europe-news/rss', regionHint: 'europe' },
  { url: 'https://www.theguardian.com/world/africa/rss', regionHint: 'africa' },
  // NPR
  { url: 'https://feeds.npr.org/1003/rss.xml', regionHint: 'us' },
  { url: 'https://feeds.npr.org/1125/rss.xml', regionHint: 'east-asia' },
  { url: 'https://feeds.npr.org/1009/rss.xml', regionHint: 'middle-east' },
  { url: 'https://feeds.npr.org/1124/rss.xml', regionHint: 'europe' },
  { url: 'https://feeds.npr.org/1126/rss.xml', regionHint: 'africa' },
  // The Economist — no Middle East/Africa entry: its only feed for those is
  // the combined middle-east-and-africa section, which no single hint fits.
  { url: 'https://www.economist.com/united-states/rss.xml', regionHint: 'us' },
  { url: 'https://www.economist.com/asia/rss.xml', regionHint: 'east-asia' },
  { url: 'https://www.economist.com/europe/rss.xml', regionHint: 'europe' },
  // CNBC — no Middle East/Africa section feeds exist
  { url: 'https://www.cnbc.com/id/15837362/device/rss/rss.html', regionHint: 'us' },
  { url: 'https://www.cnbc.com/id/19832390/device/rss/rss.html', regionHint: 'east-asia' },
  { url: 'https://www.cnbc.com/id/19794221/device/rss/rss.html', regionHint: 'europe' },
];

export interface RawStory {
  title: string;
  url: string;
  source: string;
  publishedAt: Date;
  snippet: string; // RSS teaser text only — never scraped full article body
  regionHint?: OverviewCategorySlug;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const FEED_TIMEOUT_MS = 10_000;

export function fetchWorldNewsFeeds(): Promise<RawStory[]> {
  return fetchRssStories(NEWS_FEEDS, DAY_MS, '[overview-ingest]');
}

// Shared RSS fetcher (Overview + Pulse): fetches every feed in parallel,
// tolerates individual feed failures, and drops items older than maxAgeMs.
export async function fetchRssStories(
  feeds: NewsFeedDescriptor[],
  maxAgeMs: number,
  logPrefix: string,
): Promise<RawStory[]> {
  const results = await Promise.allSettled(
    feeds.map(async ({ url: feedUrl, regionHint }) => {
      // Fetch manually + parseString rather than parser.parseURL(feedUrl):
      // parseURL builds its request with the legacy, deprecated url.parse()
      // (Node DEP0169) under the hood. fetch() uses the WHATWG URL API.
      const res = await fetch(feedUrl, {
        headers: { 'User-Agent': 'rss-parser', Accept: 'application/rss+xml' },
        signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Status code ${res.status}`);
      const feed = await parser.parseString(await res.text());
      const sourceName = feed.title ?? new URL(feedUrl).hostname;

      return (feed.items ?? []).map((item): RawStory => ({
        title: item.title ?? '',
        url: item.link ?? '',
        source: sourceName,
        publishedAt: item.isoDate ? new Date(item.isoDate) : new Date(),
        snippet: (item.contentSnippet ?? item.content ?? '').trim(),
        regionHint,
      }));
    })
  );

  const stories: RawStory[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') {
      stories.push(...r.value);
    } else {
      console.error(`${logPrefix} feed fetch failed:`, r.reason);
    }
  }

  const cutoff = Date.now() - maxAgeMs;
  return stories.filter((s) => s.publishedAt.getTime() >= cutoff);
}

export interface StoryCluster {
  representative: RawStory;
  members: RawStory[];
  sourceCount: number;
  priority: 'high' | 'low';
  // Present when a dedicated region feed (e.g. BBC's per-region World feeds)
  // contributed a member — a general-feed story about the same event still
  // clusters with it via the title-similarity match below.
  regionHint?: OverviewCategorySlug;
}

// NOTE: an earlier version of this guide assumed src/lib/dedup.ts already
// contained reusable near-duplicate-story clustering logic. It doesn't —
// dedup.ts is unrelated, handling X-poster repost prevention (tracking the
// last-posted URL per section via Redis), not story grouping. So this is a
// small, dependency-free implementation written specifically for this
// pipeline rather than a reuse of anything else in the codebase.

const STOPWORD_MIN_LENGTH = 3; // drop very short tokens (a, to, of, ...)
const SIMILARITY_THRESHOLD = 0.5; // fraction of shared title vocabulary to count as "the same story"

function normalizeTitle(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= STOPWORD_MIN_LENGTH),
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const word of a) {
    if (b.has(word)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return intersection / union;
}

// Single-linkage clustering by title-word overlap: a story joins the first
// existing cluster whose "anchor" (first member) shares enough vocabulary
// with it, otherwise it starts a new cluster. Good enough for a daily batch
// of a few hundred RSS items — not meant to scale far beyond that.
function groupSimilarStories(stories: RawStory[]): RawStory[][] {
  const candidates = stories.map((story) => ({
    story,
    words: normalizeTitle(story.title),
  }));

  const clusters: (typeof candidates) [] = [];

  for (const candidate of candidates) {
    const match = clusters.find(
      (cluster) => jaccardSimilarity(candidate.words, cluster[0].words) >= SIMILARITY_THRESHOLD,
    );
    if (match) {
      match.push(candidate);
    } else {
      clusters.push([candidate]);
    }
  }

  return clusters.map((cluster) => cluster.map((c) => c.story));
}

// Hosts that front other outlets' stories (Finnhub serves every Reuters item
// as a news.google.com link) — key on the reported source name instead, or a
// Reuters story arriving via both reuters.com and Google News counts twice.
const REDIRECT_HOSTS = new Set(['news.google.com']);

export function outletKey(story: RawStory): string {
  try {
    const host = new URL(story.url).hostname.replace(/^www\./, '');
    return REDIRECT_HOSTS.has(host) ? story.source.toLowerCase() : host;
  } catch {
    return story.source;
  }
}

export function clusterAndWeight(stories: RawStory[]): StoryCluster[] {
  const clusters = groupSimilarStories(stories); // groups of RawStory[]

  return clusters.map((members): StoryCluster => {
    // Count outlets, not feeds: the same outlet's World + regional feeds carry
    // different feed titles, so keying on m.source would let one outlet
    // syndicating a story to two of its feeds self-corroborate.
    const distinctSources = new Set(members.map(outletKey));
    const sourceCount = distinctSources.size;

    // 2+ distinct sources confirming a story = high priority
    const priority: StoryCluster['priority'] = sourceCount >= 2 ? 'high' : 'low';

    // Prefer BBC/NYT phrasing as the representative snippet over CNBC
    const representative =
      members.find((m) => m.source.includes('BBC') || m.source.includes('New York Times')) ??
      members[0];

    const regionHint = members.find((m) => m.regionHint)?.regionHint;

    return { representative, members, sourceCount, priority, regionHint };
  });
}

const GEOPOLITICS_KEYWORDS = [
  'sanctions', 'election', 'military', 'diplomacy', 'border',
  'ceasefire', 'treaty', 'summit', 'coup', 'invasion', 'nato',
  'united nations', 'security council',
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Word-boundary matching avoids false positives like "coup" matching inside
// an unrelated word containing that substring.
const GEOPOLITICS_KEYWORD_PATTERNS = GEOPOLITICS_KEYWORDS.map(
  (k) => new RegExp(`\\b${escapeRegExp(k)}\\b`, 'i')
);

export function isGeopoliticsRelevant(story: RawStory): boolean {
  const text = `${story.title} ${story.snippet}`;
  return GEOPOLITICS_KEYWORD_PATTERNS.some((pattern) => pattern.test(text));
}

