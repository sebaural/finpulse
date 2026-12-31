import type { MetadataRoute } from 'next';
import { getPrisma } from '@/lib/db';
import { PULSE_SLUGS } from '@/lib/pulse-categories';
import { SITE_URL } from '@/lib/seo';

export const revalidate = 3600;

// Static pages and fixed section hubs. Article URLs (legacy verticals,
// /topics/, /pulse/) and /topics/{topic} hubs are submitted solely via
// sitemap-dynamic.xml so no URL is listed twice. The section and Pulse hubs
// are where every article's BreadcrumbList points and where crawlers find the
// paginated archives, so they must be submitted too.
async function latest(label: string, query: () => Promise<Date | null | undefined>) {
  try {
    return (await query()) ?? undefined;
  } catch (err) {
    console.error(`[sitemap] no lastmod for ${label}`, err);
    return undefined;
  }
}

// lastmod is the newest content on the page, and is left out where it isn't
// known: Google ignores the field on sites where it is always "now".
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const prisma = getPrisma();
  const newest = { orderBy: { createdAt: 'desc' }, select: { createdAt: true } } as const;
  const [geopolitics, markets, tech, macro, overview, ...pulse] = await Promise.all([
    latest('geopolitics', async () => (await prisma.geopoliticsArticle.findFirst(newest))?.createdAt),
    latest('markets', async () => (await prisma.marketsArticle.findFirst(newest))?.createdAt),
    latest('tech', async () => (await prisma.techArticle.findFirst(newest))?.createdAt),
    latest('macro', async () => (await prisma.macroArticle.findFirst(newest))?.createdAt),
    latest('overview', async () => (await prisma.overviewDay.findFirst(newest))?.createdAt),
    ...PULSE_SLUGS.map((pulseSlug) =>
      latest(pulseSlug, async () =>
        (await prisma.pulseArticle.findFirst({ ...newest, where: { pulseSlug } }))?.createdAt),
    ),
  ]);
  const deepDive = [geopolitics, markets, tech]
    .filter((d) => d !== undefined)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  return [
    { url: `${SITE_URL}/`, changeFrequency: 'daily', priority: 1.0 },
    { url: `${SITE_URL}/deep-dive-analysis`, lastModified: deepDive, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE_URL}/macro-landscape`, lastModified: macro, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE_URL}/overview`, lastModified: overview, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE_URL}/geopolitics`, lastModified: geopolitics, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${SITE_URL}/markets`, lastModified: markets, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${SITE_URL}/tech`, lastModified: tech, changeFrequency: 'weekly', priority: 0.7 },
    ...PULSE_SLUGS.map((slug, i) => ({
      url: `${SITE_URL}/pulse/${slug}`,
      lastModified: pulse[i],
      changeFrequency: 'daily' as const,
      priority: 0.9,
    })),
    { url: `${SITE_URL}/about`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/editorial-standards`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/data-sources`, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE_URL}/contact`, changeFrequency: 'yearly', priority: 0.5 },
    { url: `${SITE_URL}/disclaimer`, changeFrequency: 'yearly', priority: 0.4 },
    { url: `${SITE_URL}/privacy`, changeFrequency: 'yearly', priority: 0.4 },
    { url: `${SITE_URL}/terms`, changeFrequency: 'yearly', priority: 0.4 },
  ];
}
