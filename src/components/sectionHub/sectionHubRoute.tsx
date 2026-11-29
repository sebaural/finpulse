// Shared route logic for the three section hubs, so /geopolitics, /markets and
// /tech differ only in copy. No loading.tsx sits above these routes, so
// notFound() for an out-of-range ?page is a real 404 (not a soft-404).

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buildMetadata, canonicalUrl } from '@/lib/seo';
import { getSectionHubData, SECTION_HUB_PAGE_SIZE, type SectionVertical } from '@/lib/section-hub';
import SectionHubPage from './SectionHubPage';

export interface SectionHubConfig {
  vertical: SectionVertical;
  label: string;
  heading: string;
  intro: string;
  title: string;
  description: string;
  ogTitle: string;
  ogDescription: string;
}

export type SectionSearchParams = Promise<{ page?: string | string[] }>;

function parsePage(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return 1;
  if (!/^\d+$/.test(value)) return null;
  const n = Number.parseInt(value, 10);
  return n >= 1 ? n : null;
}

export async function sectionHubMetadata(
  config: SectionHubConfig,
  searchParams: SectionSearchParams,
): Promise<Metadata> {
  const page = parsePage((await searchParams).page) ?? 1;
  const metadata = buildMetadata({
    title: page > 1 ? `${config.title} — Page ${page}` : config.title,
    description: config.description,
    path: `/${config.vertical}`,
    ogTitle: config.ogTitle,
    ogDescription: config.ogDescription,
  });
  if (page === 1) return metadata;

  // canonicalUrl() drops query strings; each archive page is its own canonical.
  const url = `${canonicalUrl(`/${config.vertical}`)}?page=${page}`;
  return { ...metadata, alternates: { canonical: url }, openGraph: { ...metadata.openGraph, url } };
}

export async function renderSectionHub(config: SectionHubConfig, searchParams: SectionSearchParams) {
  const page = parsePage((await searchParams).page);
  if (page === null) notFound();

  const data = await getSectionHubData(config.vertical, page);
  const pageCount = Math.max(1, Math.ceil(data.total / SECTION_HUB_PAGE_SIZE));
  if (page > pageCount) notFound();

  return (
    <SectionHubPage
      vertical={config.vertical}
      label={config.label}
      heading={config.heading}
      intro={config.intro}
      data={data}
      page={page}
      pageCount={pageCount}
    />
  );
}
