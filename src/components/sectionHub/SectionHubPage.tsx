// Server-rendered section hub for /geopolitics, /markets and /tech: the full
// briefing archive (paginated with plain links so every briefing is
// crawlable) plus the vertical's topic hubs. Same dark shell as /topics/{t}.

import Image from 'next/image';
import Link from 'next/link';
import NavMenu from '@/components/topNav/NavMenu';
import { breadcrumbSchema, canonicalUrl, jsonLd } from '@/lib/seo';
import type { SectionHubData, SectionVertical } from '@/lib/section-hub';
import '@/components/geopolitics/geopolitics.css';
import './section-hub.css';

interface Props {
  vertical: SectionVertical;
  label: string;
  heading: string;
  intro: string;
  data: SectionHubData;
  page: number;
  pageCount: number;
}

const EXCERPT_CHARS = 220;

function formatDate(d: Date): string {
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

// Summaries open with an "INTRODUCTION" label line; the excerpt is the prose.
function excerpt(summary: string): string {
  const text = summary
    .replace(/^\s*INTRODUCTION\s*/i, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= EXCERPT_CHARS) return text;
  const cut = text.slice(0, EXCERPT_CHARS);
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

export function sectionPagePath(vertical: SectionVertical, page: number): string {
  return page > 1 ? `/${vertical}?page=${page}` : `/${vertical}`;
}

export default function SectionHubPage({ vertical, label, heading, intro, data, page, pageCount }: Props) {
  const breadcrumbs = breadcrumbSchema([
    { name: 'Home', url: canonicalUrl('/') },
    { name: label, url: canonicalUrl(`/${vertical}`) },
  ]);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbs) }} />
      <div className="geo-root">
        <div className="geo-top-nav section-hub-topnav">
          <Link href="/" className="logo section-hub-logo">
            <Image
              src="/macrostance-logo-512.png"
              alt="MacroStance mark"
              className="logo-mark"
              width={40}
              height={40}
              priority
            />
            <span>MacroStance</span>
          </Link>
          <NavMenu variant="dark" />
        </div>

        <main className="geo-main">
          <nav className="section-hub-crumbs" aria-label="Breadcrumb">
            <Link href="/">Home</Link> <span aria-hidden="true">›</span> <span>{label}</span>
          </nav>
          <h1 className="geo-headline">
            {heading}
            {page > 1 && <span className="section-hub-pagenum"> — Page {page}</span>}
          </h1>
          <hr className="geo-rule" />
          <p className="geo-tagline">{intro}</p>

          {page === 1 && data.topics.length > 0 && (
            <section aria-labelledby="section-hub-topics">
              <h2 id="section-hub-topics" className="geo-sources-title">
                Topics
              </h2>
              <ul className="section-hub-topics">
                {data.topics.map((t) => (
                  <li key={t.slug}>
                    <Link href={`/topics/${t.slug}`}>
                      {t.name} <span className="section-hub-count">{t.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="section-hub-briefings">
            <h2 id="section-hub-briefings" className="geo-sources-title">
              {page === 1 ? 'Latest briefings' : 'Briefings archive'}
            </h2>
            {data.briefings.length === 0 ? (
              <p className="geo-tagline">No briefings published yet.</p>
            ) : (
              <ol className="section-hub-list">
                {data.briefings.map((b) => (
                  <li key={b.href} className="section-hub-item">
                    <time className="geo-source-name" dateTime={b.createdAt.toISOString()}>
                      {formatDate(b.createdAt)}
                    </time>
                    <h3 className="section-hub-title">
                      <Link href={b.href}>{b.title}</Link>
                    </h3>
                    <p className="section-hub-excerpt">{excerpt(b.summary)}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {pageCount > 1 && (
            <nav className="section-hub-pager" aria-label={`${label} archive pages`}>
              {page > 1 ? (
                <Link href={sectionPagePath(vertical, page - 1)} rel="prev">
                  ← Newer
                </Link>
              ) : (
                <span />
              )}
              <span className="section-hub-pageinfo">
                Page {page} of {pageCount}
              </span>
              {page < pageCount ? (
                <Link href={sectionPagePath(vertical, page + 1)} rel="next">
                  Older →
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </main>
      </div>
    </>
  );
}
