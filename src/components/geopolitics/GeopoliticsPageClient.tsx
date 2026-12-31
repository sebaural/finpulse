// src/components/geopolitics/GeopoliticsPageClient.tsx
'use client';

import { type ReactElement, type ReactNode, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import type { SummaryArticle } from '@/types/geopolitics';
import AiNotice from '@/components/AiNotice/AiNotice';
import NavMenu from '@/components/topNav/NavMenu';
import './geopolitics.css';

interface Props {
  breadcrumbs?: ReactNode;
  articles: SummaryArticle[];
  initialArticleId?: string;
}

function formatShortDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(year, month - 1, day);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatFullDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(year, month - 1, day);
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

const ARTICLE_HEADERS = [
  'INTRODUCTION',
  'HISTORICAL CONTEXT',
  'PRIMARY STAKEHOLDERS',
  'ECONOMIC IMPLICATIONS',
  'FUTURE PROJECTIONS',
  'BEST CASE:',
  'BASE CASE:',
  'WORST CASE:',
];

function renderSummary(summary: string): ReactElement[] {
  const clean = summary.replace(/\*\*/g, '');
  return clean.split('\n\n').flatMap((block, bi) => {
    const trimmed = block.trim();
    if (!trimmed) return [];
    const upper = trimmed.toUpperCase();
    const header = ARTICLE_HEADERS.find(
      (h) => upper === h || upper.startsWith(h + ' ') || upper.startsWith(h + '\n'),
    );
    if (header) {
      const rest = trimmed.slice(header.length).replace(/^[\s\u2014\-]+/, '').trim();
      if (!rest) return [<h2 key={bi}>{trimmed.slice(0, header.length)}</h2>];
      return [
        <h2 key={`${bi}h`}>{trimmed.slice(0, header.length)}</h2>,
        <p key={`${bi}p`}>{rest}</p>,
      ];
    }
    return [<p key={bi}>{trimmed}</p>];
  });
}

export default function GeopoliticsPageClient({ articles, initialArticleId, breadcrumbs }: Props) {
  const [selected, setSelected] = useState<SummaryArticle | null>(
    (initialArticleId ? (articles.find((a) => a.id === initialArticleId) ?? articles[0]) : articles[0]) ?? null,
  );
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 768px)');

    const syncViewportState = (matches: boolean) => {
      setIsMobileViewport(matches);

      if (!matches) {
        setIsMobileSidebarOpen(false);
      }
    };

    syncViewportState(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      syncViewportState(event.matches);
    };

    mediaQuery.addEventListener('change', handleChange);

    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, []);

  const handleSidebarToggle = () => {
    if (!isMobileViewport) {
      return;
    }

    setIsMobileSidebarOpen((current) => !current);
  };

  const handleArticleSelect = (article: SummaryArticle) => {
    setSelected(article);

    if (isMobileViewport) {
      setIsMobileSidebarOpen(false);
    }
  };

  return (
    <div className="geo-root">
        {/* ── Top nav bar ── */}
        <div className="geo-top-nav" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 24px', borderBottom: '1px solid #1e2530', background: '#111418' }}>
          <Link href="/" className="logo" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Image src="/macrostance-logo-512.png" alt="MacroStance mark" className="logo-mark" width={40} height={40} priority />
            <span>MacroStance</span>
          </Link>
          <NavMenu variant="dark" />
        </div>

        {/* ── Page Header ── */}
        <header className="geo-header">
          {/* Section wordmark, NOT the page heading — kept out of the heading
              outline so each briefing's title owns the unique <h1>. */}
          <div className="geo-masthead">
            Geopolitics <em>of the Day</em>
          </div>
          <div className="geo-statusbar">
            {/* <span className="geo-statusbar-item">
              <strong>Updated</strong> daily at 15:00 UTC
            </span> */}
            <span className="geo-statusbar-item">
              <strong>{articles.length}</strong> briefings archived
            </span>
          </div>
        </header>

        {/* ── Body Layout ── */}
        <div className="geo-layout">
          {/* Sidebar */}
          <aside className="geo-sidebar">
            <button
              type="button"
              className={`geo-sidebar-header${isMobileSidebarOpen ? ' is-open' : ''}`}
              onClick={handleSidebarToggle}
              aria-expanded={isMobileViewport ? isMobileSidebarOpen : true}
              aria-controls="geo-sidebar-items"
            >
              <span>Archive</span>
              <span className="geo-sidebar-arrow" aria-hidden="true">▾</span>
            </button>
            <div
              id="geo-sidebar-items"
              className={`geo-sidebar-items${isMobileSidebarOpen ? ' is-open' : ''}`}
            >
              <div className="geo-sidebar-items-inner">
                {articles.map((a) => (
                  <Link
                    key={a.id}
                    href={`/geopolitics/${a.slug}`}
                    className={`geo-sidebar-item${selected?.id === a.id ? ' active' : ''}`}
                    onClick={() => handleArticleSelect(a)}
                  >
                    <div className="geo-sidebar-date">{formatShortDate(a.date)}</div>
                    <div className="geo-sidebar-title">{a.title}</div>
                    <div className="geo-sidebar-region">{a.region}</div>
                  </Link>
                ))}
              </div>
            </div>
          </aside>

          {/* Main */}
          <main className="geo-main">
            {breadcrumbs}
            {!selected ? (
              <div className="geo-empty">
                <span className="geo-empty-globe">🌐</span>
                <h1 className="geo-empty-heading">No summaries yet</h1>
                <p className="geo-empty-text">No briefings are available right now.</p>
              </div>
            ) : (
              <article>
                <div className="geo-article-meta">
                  <span className="geo-region-badge">{selected.region}</span>
                  <span className="geo-article-date">{formatFullDate(selected.date)}</span>
                </div>

                <h1 className="geo-headline">{selected.title}</h1>
                <hr className="geo-rule" />
                <AiNotice scope="article" />

                <div className="geo-body">
                  {renderSummary(selected.summary)}
                </div>

                <section className="geo-takeaways">
                  <h2 className="geo-takeaways-title">Key Takeaways</h2>
                  {selected.keyPoints.map((point, i) => (
                    <div key={i} className="geo-takeaway-item">
                      <span className="geo-takeaway-arrow" aria-hidden="true">▸</span>
                      <p>{point}</p>
                    </div>
                  ))}
                </section>

                <div className="geo-tags">
                  {selected.tags.map((tag) => (
                    <span key={tag} className="geo-tag">{tag}</span>
                  ))}
                </div>

                <section>
                  <h2 className="geo-sources-title">Source Articles</h2>
                  <div className="geo-sources-grid">
                    {selected.sourceArticles.filter((src) => !src.url.includes('rt.com')).map((src, i) => (
                      <div key={i} className="geo-source-card">
                        <p className="geo-source-name">{src.source}</p>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="geo-source-link"
                        >
                          {src.title}
                        </a>
                      </div>
                    ))}
                  </div>
                </section>
              </article>
            )}
          </main>
        </div>
      </div>
  );
}
