import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import AiNotice from '@/components/AiNotice/AiNotice';
import Breadcrumbs from '@/components/Breadcrumbs/Breadcrumbs';
import NavMenu from '@/components/topNav/NavMenu';
import MacroPageClient from '@/components/macro/MacroPageClient';
import { listTopicArticles } from '@/lib/topics-service';
import { parsePage, type PageSearchParams } from '@/lib/page-param';
import { excerpt } from '@/lib/excerpt';
import { getLatestMacroResponse } from '@/lib/macro-service';
import { buildMetadata, canonicalUrl } from '@/lib/seo';
import './deep-dive-analysis.css';
import './deep-dive-teaser.css';

const PATH = '/deep-dive-analysis';
const PAGE_SIZE = 20;

export const revalidate = 30;

interface Props {
  searchParams: PageSearchParams;
}

function pagePath(page: number): string {
  return page > 1 ? `${PATH}?page=${page}` : PATH;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const page = parsePage((await searchParams).page) ?? 1;
  const metadata = buildMetadata({
    title: page > 1 ? `Deep-Dive Analysis — Page ${page}` : 'Deep-Dive Analysis',
    description:
      'Deep-Dive Analysis dissects defining geopolitical, macroeconomic, technology, and policy issues through their historical roots and the competing incentives of key players.',
    path: PATH,
    ogTitle: 'Deep-Dive Analysis — MacroStance',
    ogDescription:
      'Structural forces behind the headlines — historical roots, key players, and competing incentives, one issue at a time.',
  });
  if (page === 1) return metadata;

  // canonicalUrl() drops query strings; each archive page is its own canonical.
  const url = `${canonicalUrl(PATH)}?page=${page}`;
  return { ...metadata, alternates: { canonical: url }, openGraph: { ...metadata.openGraph, url } };
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export default async function Page({ searchParams }: Props) {
  const page = parsePage((await searchParams).page);
  if (page === null) notFound();

  const [{ articles, total }, macroInitial] = await Promise.all([
    listTopicArticles(page, PAGE_SIZE),
    getLatestMacroResponse(),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > pageCount) notFound();

  return (
    <>
      <header>
        <div className="header-inner">
          <Link href="/" className="logo" style={{ textDecoration: 'none' }}>
            <Image src="/macrostance-logo-512.png" alt="MacroStance mark" className="logo-mark" width={40} height={40} priority />
            <span>MacroStance</span>
          </Link>
          <NavMenu />
        </div>
      </header>

      <main className="page deep-dive-page">
        <Breadcrumbs items={[{ name: 'Deep-Dive Analysis', href: PATH }]} />
        <div className="deep-dive-layout">
          <div className="deep-dive-main">
            <section className="deep-dive-hero">
              <h1 className="deep-dive-title">
                Deep-Dive Analysis{page > 1 ? ` — Page ${page}` : ''}
              </h1>
              <p className="deep-dive-hero-desc">
                Latest deep dives in geopolitics, markets, and tech, sorted
                by date. Each entry breaks down the history, incentives, and
                broader trends driving today&apos;s defining issues.
              </p>
              <AiNotice scope="section" />
            </section>

            {articles.length > 0 ? (
              <div className="deep-dive-list">
                {articles.map((item) => (
                  <Link
                    key={item.id}
                    className="deep-dive-item"
                    href={`/topics/${item.topic.slug}/${item.slug}`}
                  >
                    <div className="deep-dive-item-source">
                      {item.topic.name} ·{' '}
                      <time dateTime={item.createdAt.toISOString()}>{formatDate(item.createdAt)}</time>
                    </div>
                    <h2 className="deep-dive-item-title">{item.title}</h2>
                    <p className="deep-dive-item-excerpt">{excerpt(item.summary)}</p>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="deep-dive-empty">No Deep-Dive articles yet.</p>
            )}

            {pageCount > 1 && (
              <nav className="deep-dive-pager" aria-label="Deep-Dive archive pages">
                {page > 1 ? (
                  <Link href={pagePath(page - 1)} rel="prev">
                    ← Newer
                  </Link>
                ) : (
                  <span />
                )}
                <span>
                  Page {page} of {pageCount}
                </span>
                {page < pageCount ? (
                  <Link href={pagePath(page + 1)} rel="next">
                    Older →
                  </Link>
                ) : (
                  <span />
                )}
              </nav>
            )}
          </div>

          <aside className="deep-dive-aside">
            <section className="widget macro-landscape-widget">
              <MacroPageClient initial={macroInitial} />
            </section>
          </aside>
        </div>
      </main>
    </>
  );
}
