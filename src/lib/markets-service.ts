// src/lib/markets-service.ts
//
// Read access to the markets articles. New ones are written by deep-dive-service.ts.

import { getPrisma } from './db';
import type { SummaryArticle, SourceArticle } from '@/types/markets';
import { canonicalizeSlug, safeDecodeSlug, toSlug } from '@/lib/summary-pipeline';

function mapDbToSummary(row: {
  id: string;
  title: string;
  slug: string;
  summary: string;
  keyPoints: unknown;
  sourceArticles: unknown;
  region: string;
  tags: unknown;
  date: string;
  createdAt: Date;
}): SummaryArticle {
  const canonicalSlug = canonicalizeSlug(row.slug || toSlug(row.title));

  return {
    id: row.id,
    title: row.title,
    slug: canonicalSlug,
    summary: row.summary,
    keyPoints: Array.isArray(row.keyPoints) ? (row.keyPoints as string[]) : [],
    sourceArticles: Array.isArray(row.sourceArticles)
      ? (row.sourceArticles as SourceArticle[])
      : [],
    region: row.region,
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    date: row.date,
    createdAt: row.createdAt,
  };
}

export async function getMarketsSummaryArticles(limit = 20): Promise<SummaryArticle[]> {
  try {
    const prisma = getPrisma();
    const rows = await prisma.marketsArticle.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(mapDbToSummary);
  } catch (error) {
    console.error('[markets-service] failed to load summary articles', error);
    return [];
  }
}

// Direct slug lookup so article routes resolve any stored article, not just
// the latest N rows (older sitemap URLs were 404ing).
export async function getMarketsSummaryArticleBySlug(slug: string): Promise<SummaryArticle | null> {
  try {
    const prisma = getPrisma();
    // Route params can arrive percent-encoded (d%C3%A9tente) while stored
    // slugs may keep accents (détente), so try every plausible spelling.
    const decoded = safeDecodeSlug(slug);
    const candidates = [slug, decoded, decoded.normalize('NFC'), canonicalizeSlug(slug)];
    let row = await prisma.marketsArticle.findFirst({
      where: { slug: { in: Array.from(new Set(candidates)) } },
    });
    if (!row) {
      // Sitemap and canonical URLs use the accent-free form (détente → detente)
      // while the stored slug may keep the accent, so no candidate above
      // matches. Only stored slugs with non-ASCII characters can differ from
      // their canonical form, so scan just those (slug column only).
      const target = canonicalizeSlug(slug);
      const accented = await prisma.$queryRaw<{ id: string; slug: string }[]>`
        SELECT id, slug FROM markets_articles WHERE slug ~ '[^a-z0-9-]'`;
      const hit = accented.find((r) => canonicalizeSlug(r.slug) === target);
      if (hit) row = await prisma.marketsArticle.findUnique({ where: { id: hit.id } });
    }
    return row ? mapDbToSummary(row) : null;
  } catch (error) {
    console.error('[markets-service] failed to load summary article by slug', error);
    return null;
  }
}
