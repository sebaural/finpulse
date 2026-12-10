import { NextResponse } from 'next/server';
import { getPrisma } from '@/lib/db';
import { SITE_URL } from '@/lib/seo';
import { canonicalizeSlug, toSlug } from '@/lib/summary-pipeline';
import { hasBannedPhrase } from '@/lib/pulse-quality';

// Revalidate every 12 hours on Vercel
export const revalidate = 43200;

type ArticleRow = { slug: string; title: string; updatedAt: Date };

function buildEntry(
  section: 'geopolitics' | 'markets' | 'tech',
  row: ArticleRow,
): string {
  // The legacy page's canonical uses the accent-free form (détente → detente).
  const slug = row.slug ? canonicalizeSlug(row.slug) : toSlug(row.title);
  const loc = `${SITE_URL}/${section}/${slug}`;
  const mod = row.updatedAt.toISOString();
  return (
    `  <url>\n` +
    `    <loc>${loc}</loc>\n` +
    `    <lastmod>${mod}</lastmod>\n` +
    `    <changefreq>daily</changefreq>\n` +
    `    <priority>0.7</priority>\n` +
    `  </url>\n`
  );
}

type TopicArticleRow = { slug: string; updatedAt: Date; topic: { slug: string } | null };

type PulseRow = { pulseSlug: string; articleSlug: string; updatedAt: Date };
type PulseSitemapRow = PulseRow & { title: string; summary: string | null; body: string | null };

// Pulse articles from before the 2026-09-27 switch to RSS/NewsAPI/Finnhub +
// RunPod are templated GDELT "signals" pieces ("Strategic Landscape Holds
// Steady Amid Low-Intensity Signals"); some later ones copied a prompt example
// verbatim (pulse-quality BANNED_PHRASES). Both stay live, indexable and
// internally linked — noindexing Pulse is ruled out — but they are no longer
// submitted here, so the sitemap pushes Google only at the stronger pages.
const PULSE_SITEMAP_SINCE = new Date('2026-09-27T00:00:00Z');

function isPulseSitemapWorthy(row: { title: string; summary: string | null; body: string | null }): boolean {
  return !hasBannedPhrase([row.title, row.summary ?? '', row.body ?? ''].join('\n'));
}

function buildPulseEntry(row: PulseRow): string {
  const loc = `${SITE_URL}/pulse/${row.pulseSlug}/${row.articleSlug}`;
  const mod = row.updatedAt.toISOString();
  return (
    `  <url>\n` +
    `    <loc>${loc}</loc>\n` +
    `    <lastmod>${mod}</lastmod>\n` +
    `    <changefreq>daily</changefreq>\n` +
    `    <priority>0.7</priority>\n` +
    `  </url>\n`
  );
}

// A /topics/{topic} hub is submitted once it holds at least this many
// articles — a one-article hub is a thin page that duplicates its article.
const MIN_TOPIC_HUB_ARTICLES = 2;

function buildTopicHubEntries(rows: TopicArticleRow[]): string {
  const hubs = new Map<string, { count: number; lastmod: Date }>();
  for (const row of rows) {
    if (!row.topic) continue;
    const hub = hubs.get(row.topic.slug);
    if (!hub) hubs.set(row.topic.slug, { count: 1, lastmod: row.updatedAt });
    else {
      hub.count += 1;
      if (row.updatedAt > hub.lastmod) hub.lastmod = row.updatedAt;
    }
  }
  return [...hubs]
    .filter(([, hub]) => hub.count >= MIN_TOPIC_HUB_ARTICLES)
    .map(
      ([slug, hub]) =>
        `  <url>\n` +
        `    <loc>${SITE_URL}/topics/${slug}</loc>\n` +
        `    <lastmod>${hub.lastmod.toISOString()}</lastmod>\n` +
        `    <changefreq>daily</changefreq>\n` +
        `    <priority>0.8</priority>\n` +
        `  </url>\n`,
    )
    .join('');
}

function buildTopicEntry(row: TopicArticleRow): string {
  if (!row.topic || !row.slug) return '';
  const loc = `${SITE_URL}/topics/${row.topic.slug}/${row.slug}`;
  const mod = row.updatedAt.toISOString();
  return (
    `  <url>\n` +
    `    <loc>${loc}</loc>\n` +
    `    <lastmod>${mod}</lastmod>\n` +
    `    <changefreq>weekly</changefreq>\n` +
    `    <priority>0.8</priority>\n` +
    `  </url>\n`
  );
}

// Runs one query in isolation. If it fails, logs the error with a tag
// identifying which section broke and returns an empty array instead of
// throwing — so one bad table/connection can only ever drop that section's
// URLs from the sitemap, never take down the whole response.
async function safeQuery<T>(label: string, fn: () => Promise<T[]>): Promise<T[]> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[sitemap-dynamic] failed to load "${label}" rows, omitting from sitemap`, err);
    return [];
  }
}

export async function GET() {
  const prisma = getPrisma();
  const select = { slug: true, title: true, updatedAt: true } as const;

  const topicSelect = {
    slug: true,
    updatedAt: true,
    topic: { select: { slug: true } },
  } as const;
  const topicWhere = { NOT: { topicId: null } } as const;

  const pulseSelect = {
    pulseSlug: true,
    articleSlug: true,
    updatedAt: true,
    title: true,
    summary: true,
    body: true,
  } as const;

  // Each section is fetched independently via safeQuery, and all of them run
  // concurrently via Promise.all around the already-caught promises — so
  // this Promise.all can never reject, since every individual promise
  // resolves to either real rows or an empty array on failure.
  // Topic-linked rows that have their own /topics/ storyline copy: the legacy
  // briefing URL is then a distinct, self-canonical page and is listed too.
  const distinctWhere = { topicId: { not: null }, topicSummary: { not: null } };

  const [
    geopolitics, markets, tech, pulse, geoTopics, marketTopics, techTopics,
    geoDistinct, marketDistinct, techDistinct,
  ] =
    await Promise.all([
      // topicId: null — topic-linked rows are submitted only via buildTopicEntry
      // below, at their canonical /topics/... URL, so we never double-submit
      // the same article at two URLs in the same sitemap.
      safeQuery<ArticleRow>('geopolitics', () =>
        prisma.geopoliticsArticle.findMany({ where: { topicId: null }, select, orderBy: { updatedAt: 'desc' } }),
      ),
      safeQuery<ArticleRow>('markets', () =>
        prisma.marketsArticle.findMany({ where: { topicId: null }, select, orderBy: { updatedAt: 'desc' } }),
      ),
      safeQuery<ArticleRow>('tech', () =>
        prisma.techArticle.findMany({ where: { topicId: null }, select, orderBy: { updatedAt: 'desc' } }),
      ),
      safeQuery<PulseSitemapRow>('pulse', () =>
        prisma.pulseArticle.findMany({
          where: { createdAt: { gte: PULSE_SITEMAP_SINCE } },
          select: pulseSelect,
          orderBy: { updatedAt: 'desc' },
        }),
      ),
      safeQuery<TopicArticleRow>('geopolitics-topics', () =>
        prisma.geopoliticsArticle.findMany({ where: topicWhere, select: topicSelect }),
      ),
      safeQuery<TopicArticleRow>('markets-topics', () =>
        prisma.marketsArticle.findMany({ where: topicWhere, select: topicSelect }),
      ),
      safeQuery<TopicArticleRow>('tech-topics', () =>
        prisma.techArticle.findMany({ where: topicWhere, select: topicSelect }),
      ),
      safeQuery<ArticleRow>('geopolitics-distinct', () =>
        prisma.geopoliticsArticle.findMany({ where: distinctWhere, select, orderBy: { updatedAt: 'desc' } }),
      ),
      safeQuery<ArticleRow>('markets-distinct', () =>
        prisma.marketsArticle.findMany({ where: distinctWhere, select, orderBy: { updatedAt: 'desc' } }),
      ),
      safeQuery<ArticleRow>('tech-distinct', () =>
        prisma.techArticle.findMany({ where: distinctWhere, select, orderBy: { updatedAt: 'desc' } }),
      ),
    ]);

  // Some verticals hold several rows with the same slug under one topic; they
  // all resolve to a single /topics/ URL, so emit each URL only once.
  const seenTopicUrls = new Set<string>();
  const topicRows = [...geoTopics, ...marketTopics, ...techTopics].filter((r) => {
    if (!r.topic || !r.slug) return false;
    const key = `${r.topic.slug}/${r.slug}`;
    if (seenTopicUrls.has(key)) return false;
    seenTopicUrls.add(key);
    return true;
  });

  // A topic-less legacy row whose slug is shared with a topic-linked row
  // renders that row, so its canonical points at /topics/ — listing it would
  // submit a non-canonical URL. Only self-canonical legacy URLs go in.
  const topicLinkedSlugs = new Set(topicRows.map((r) => canonicalizeSlug(r.slug)));
  const selfCanonical = (r: ArticleRow) =>
    !r.slug || !topicLinkedSlugs.has(canonicalizeSlug(r.slug));

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  xml += geopolitics.filter(selfCanonical).map((r) => buildEntry('geopolitics', r)).join('');
  xml += markets.filter(selfCanonical).map((r) => buildEntry('markets', r)).join('');
  xml += tech.filter(selfCanonical).map((r) => buildEntry('tech', r)).join('');
  xml += geoDistinct.map((r) => buildEntry('geopolitics', r)).join('');
  xml += marketDistinct.map((r) => buildEntry('markets', r)).join('');
  xml += techDistinct.map((r) => buildEntry('tech', r)).join('');
  xml += pulse.filter(isPulseSitemapWorthy).map(buildPulseEntry).join('');
  xml += buildTopicHubEntries(topicRows);
  xml += topicRows.map(buildTopicEntry).join('');
  xml += `</urlset>`;

  // Note: the route itself no longer has a top-level try/catch. It doesn't
  // need one — every query that can fail is already isolated in safeQuery
  // above, so nothing between here and the response can throw. If it ever
  // did, letting Next.js return its own 500 is preferable to silently
  // returning malformed XML with a 200 status.
  return new NextResponse(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=43200, stale-while-revalidate=60',
    },
  });
}
