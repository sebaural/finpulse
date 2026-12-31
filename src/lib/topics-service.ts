// src/lib/topics-service.ts

import { cache } from 'react';
import { getPrisma } from '@/lib/db';

type Vertical = 'geopolitics' | 'markets' | 'tech';

/** Stored on every source of a Deep-Dive, telling these rows from the older daily briefings. */
export const DEEP_DIVE_KIND = 'deep-dive';

/** Prisma filter matching only rows written by deep-dive-service.ts. */
export const DEEP_DIVE_WHERE = {
  topicId: { not: null },
  sourceArticles: { array_contains: [{ kind: DEEP_DIVE_KIND }] },
};

export function isDeepDive(sourceArticles: unknown): boolean {
  return (
    Array.isArray(sourceArticles) &&
    sourceArticles.some((s) => (s as { kind?: unknown } | null)?.kind === DEEP_DIVE_KIND)
  );
}

interface TopicAnalysisItem {
  id: string;
  slug: string;
  title: string;
  createdAt: Date;
  topic: { slug: string; name: string };
}

/**
 * Fetch a single article by slug, with optional vertical hint.
 *
 * Wrapped in React cache() — generateMetadata and the page component both call
 * this with the same slug; cache() deduplicates to a single DB round-trip per
 * render.
 *
 * Pass `vertical` when known to skip unnecessary table scans. Omit `vertical`
 * for exhaustive cross-table fallback (e.g. direct URL access).
 *
 * NOTE: `slug` is not a unique column in this schema (it has @default("")), so
 * lookups use findFirst — consistent with every other service in src/lib.
 */
export const fetchArticleBySlug = cache(async (slug: string, vertical?: Vertical) => {
  const prisma = getPrisma();

  if (vertical === 'geopolitics' || !vertical) {
    const geo = await prisma.geopoliticsArticle.findFirst({
      where: { slug },
      include: { topic: true },
    });
    if (geo) return { data: geo, type: 'geopolitics' as const };
  }

  if (vertical === 'markets' || !vertical) {
    const mkt = await prisma.marketsArticle.findFirst({
      where: { slug },
      include: { topic: true },
    });
    if (mkt) return { data: mkt, type: 'markets' as const };
  }

  if (vertical === 'tech' || !vertical) {
    const tech = await prisma.techArticle.findFirst({
      where: { slug },
      include: { topic: true },
    });
    if (tech) return { data: tech, type: 'tech' as const };
  }

  return null;
});

/**
 * Fetch a topic by slug together with all of its linked articles across the
 * three verticals. Cache-wrapped so generateMetadata and the hub page share a
 * single round-trip. Returns null when the topic does not exist.
 */
export const fetchTopicBySlug = cache(async (slug: string) => {
  const prisma = getPrisma();
  return prisma.topic.findUnique({
    where: { slug },
    include: {
      geopoliticsArticles: {
        select: { slug: true, title: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      },
      marketsArticles: {
        select: { slug: true, title: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      },
      techArticles: {
        select: { slug: true, title: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
});

/**
 * Fetch topic-linked articles for the homepage editorial grid.
 * Returns one latest linked article per topic, sorted by recency.
 */
export async function fetchTopicAnalysis() {
  const prisma = getPrisma();
  const topics = await prisma.topic.findMany({
    include: {
      geopoliticsArticles: {
        select: { id: true, slug: true, title: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      marketsArticles: {
        select: { id: true, slug: true, title: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      techArticles: {
        select: { id: true, slug: true, title: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });

  const topicAnalysis = topics
    .map<TopicAnalysisItem | null>((topic) => {
      const latest = [
        ...topic.geopoliticsArticles,
        ...topic.marketsArticles,
        ...topic.techArticles,
      ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];

      if (!latest) return null;

      return {
        id: latest.id,
        slug: latest.slug,
        title: latest.title,
        createdAt: latest.createdAt,
        topic: {
          slug: topic.slug,
          name: topic.name,
        },
      };
    })
    .filter((item): item is TopicAnalysisItem => item !== null)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  return { topicAnalysis };
}

export interface TopicArticle {
  id: string;
  vertical: Vertical;
  slug: string;
  title: string;
  summary: string;
  date: string;
  createdAt: Date;
  topic: { slug: string; name: string };
}

/** One page of topic-linked articles across the three sections, newest first. */
export async function listTopicArticles(
  page: number,
  pageSize: number,
): Promise<{ articles: TopicArticle[]; total: number }> {
  const prisma = getPrisma();
  const args = {
    where: { topicId: { not: null }, slug: { not: '' } },
    select: {
      id: true,
      slug: true,
      title: true,
      date: true,
      createdAt: true,
      topic: { select: { slug: true, name: true } },
    },
  } as const;
  const [geo, markets, tech] = await Promise.all([
    prisma.geopoliticsArticle.findMany(args),
    prisma.marketsArticle.findMany(args),
    prisma.techArticle.findMany(args),
  ]);

  // Rows sharing a slug within a topic share one URL, so list it once.
  const seen = new Set<string>();
  const all = [
    ...geo.map((r) => ({ ...r, vertical: 'geopolitics' as const })),
    ...markets.map((r) => ({ ...r, vertical: 'markets' as const })),
    ...tech.map((r) => ({ ...r, vertical: 'tech' as const })),
  ]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .flatMap((r) => {
      const key = `${r.topic?.slug}/${r.slug}`;
      if (!r.topic || seen.has(key)) return [];
      seen.add(key);
      return [{ ...r, topic: r.topic }];
    });

  // Article text is only loaded for the rows on this page.
  const rows = all.slice((page - 1) * pageSize, page * pageSize);
  const text = { where: { id: { in: rows.map((r) => r.id) } }, select: { id: true, summary: true } };
  const summaries = new Map(
    (
      await Promise.all([
        prisma.geopoliticsArticle.findMany(text),
        prisma.marketsArticle.findMany(text),
        prisma.techArticle.findMany(text),
      ])
    )
      .flat()
      .map((r) => [r.id, r.summary]),
  );
  return { articles: rows.map((r) => ({ ...r, summary: summaries.get(r.id) ?? '' })), total: all.length };
}
