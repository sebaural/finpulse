// src/lib/section-hub.ts
//
// Data for the /geopolitics, /markets and /tech section hubs: a paginated,
// crawlable archive of every daily briefing in the vertical plus links to its
// topic hubs. These URLs carry the site's main nav/footer links, so they must
// be stable, indexable pages (they used to 307 to whatever briefing led today).

import { getPrisma } from '@/lib/db';

export type SectionVertical = 'geopolitics' | 'markets' | 'tech';

export const SECTION_HUB_PAGE_SIZE = 24;

export interface SectionHubBriefing {
  title: string;
  summary: string;
  createdAt: Date;
  /** The briefing's canonical URL (legacy page, or /topics/ when it canonicalizes there). */
  href: string;
}

export interface SectionHubTopic {
  name: string;
  slug: string;
  count: number;
}

export interface SectionHubData {
  briefings: SectionHubBriefing[];
  total: number;
  topics: SectionHubTopic[];
}

interface BriefingRow {
  slug: string;
  title: string;
  summary: string;
  createdAt: Date;
  topicSummary: string | null;
  topic: { slug: string } | null;
}

const briefingSelect = {
  slug: true,
  title: true,
  summary: true,
  createdAt: true,
  topicSummary: true,
  topic: { select: { slug: true } },
} as const;

// Mirrors the legacy [slug] pages' canonical rule: a topic-linked row without
// its own /topics/ copy canonicalizes to /topics/, so link there directly
// rather than spend crawl on a non-canonical URL.
function briefingHref(vertical: SectionVertical, row: BriefingRow): string {
  if (row.topic && !row.topicSummary) return `/topics/${row.topic.slug}/${row.slug}`;
  return `/${vertical}/${row.slug}`;
}

async function loadRows(
  vertical: SectionVertical,
  skip: number,
  take: number,
): Promise<[BriefingRow[], number]> {
  const prisma = getPrisma();
  const args = { orderBy: { createdAt: 'desc' as const }, skip, take, select: briefingSelect };
  switch (vertical) {
    case 'geopolitics':
      return Promise.all([prisma.geopoliticsArticle.findMany(args), prisma.geopoliticsArticle.count()]);
    case 'markets':
      return Promise.all([prisma.marketsArticle.findMany(args), prisma.marketsArticle.count()]);
    case 'tech':
      return Promise.all([prisma.techArticle.findMany(args), prisma.techArticle.count()]);
  }
}

async function loadTopics(vertical: SectionVertical): Promise<SectionHubTopic[]> {
  const prisma = getPrisma();
  const relation =
    vertical === 'geopolitics'
      ? 'geopoliticsArticles'
      : vertical === 'markets'
        ? 'marketsArticles'
        : 'techArticles';
  const rows = await prisma.topic.findMany({
    where: { [relation]: { some: {} } },
    select: {
      name: true,
      slug: true,
      _count: { select: { [relation]: true } },
    },
  });
  return rows
    .map((t) => ({
      name: t.name,
      slug: t.slug,
      count: (t._count as Record<string, number>)[relation] ?? 0,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export async function getSectionHubData(
  vertical: SectionVertical,
  page: number,
): Promise<SectionHubData> {
  try {
    const skip = (page - 1) * SECTION_HUB_PAGE_SIZE;
    const [[rows, total], topics] = await Promise.all([
      loadRows(vertical, skip, SECTION_HUB_PAGE_SIZE),
      loadTopics(vertical),
    ]);
    return {
      briefings: rows.map((row) => ({
        title: row.title,
        summary: row.summary,
        createdAt: row.createdAt,
        href: briefingHref(vertical, row),
      })),
      total,
      topics,
    };
  } catch (error) {
    console.error(`[section-hub] failed to load ${vertical} hub`, error);
    return { briefings: [], total: 0, topics: [] };
  }
}
