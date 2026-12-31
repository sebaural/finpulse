import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import AiNotice from '@/components/AiNotice/AiNotice';
import Breadcrumbs from '@/components/Breadcrumbs/Breadcrumbs';
import PulseHeader from '@/components/pulse/PulseHeader';
import { PULSE_CATEGORIES, resolvePulseSlug } from '@/lib/pulse-categories';
import { formatPulseDisplayDate, getPulseDisplayDateSource } from '@/lib/pulse-date';
import { isHtmlFragment, sanitizeArticleHtml } from '@/lib/article-html';
import {
  findPulseArticleByArticleSlug,
  getPulseArticleBySlug,
  getLatestArticlePerCategory,
  getPulseNeighbours,
} from '@/lib/pulse-service';
import { generateArticleMetadata } from '@/lib/metadata';
import { DEFAULT_OG_IMAGE, canonicalUrl, newsArticleSchema } from '@/lib/seo';
import { truncateDescription } from '@/lib/stripMarkdown';
import { getPulseSchemaMarkup } from '@/types/pulse';
import '@/components/pulse/pulse.css';

import { PulseHighlights } from '@/components/pulse/PulseHighlights';

export const dynamic = 'force-dynamic';

interface ArticlePageProps {
  params: Promise<{ pulseSlug: string; articleSlug: string }>;
}

// Articles that moved category (e.g. information→technology rename) 308 to their
// current URL instead of soft-404ing (200 + Next's auto "noindex"). Called from
// generateMetadata too, which Next resolves before streaming for crawlers, so
// Googlebot gets a real redirect status rather than a meta refresh.
async function redirectIfMoved(rawPulseSlug: string, articleSlug: string): Promise<void> {
  const moved = await findPulseArticleByArticleSlug(articleSlug);
  if (moved && moved.pulseSlug !== resolvePulseSlug(rawPulseSlug)) {
    permanentRedirect(`/pulse/${moved.pulseSlug}/${articleSlug}`);
  }
}

export async function generateMetadata({ params }: ArticlePageProps): Promise<Metadata> {
  const { pulseSlug: rawPulseSlug, articleSlug } = await params;
  const pulseSlug = resolvePulseSlug(rawPulseSlug);
  const article = pulseSlug ? await getPulseArticleBySlug(pulseSlug, articleSlug) : null;
  if (!pulseSlug || !article) {
    await redirectIfMoved(rawPulseSlug, articleSlug);
    return {};
  }

  return generateArticleMetadata({
    section: 'pulse',
    title: article.title,
    summary: article.summary ?? article.body ?? article.title,
    slug: `${pulseSlug}/${articleSlug}`,
    publishedTime: article.publishedAt ?? undefined,
    modifiedTime: article.observedEnd ?? article.publishedAt ?? undefined,
    tags: [article.category, pulseSlug],
    canonicalUrl: canonicalUrl(`/pulse/${pulseSlug}/${articleSlug}`),
  });
}

export default async function PulseArticlePage({ params }: ArticlePageProps) {
  const { pulseSlug: rawPulseSlug, articleSlug } = await params;
  const pulseSlug = resolvePulseSlug(rawPulseSlug);
  const article = pulseSlug ? await getPulseArticleBySlug(pulseSlug, articleSlug) : null;
  if (!pulseSlug || !article) {
    await redirectIfMoved(rawPulseSlug, articleSlug);
    notFound();
  }
  const config = PULSE_CATEGORIES[pulseSlug];
  const breadcrumbDate = formatPulseDisplayDate(getPulseDisplayDateSource(article));
  const articlePath = `/pulse/${pulseSlug}/${articleSlug}`;
  const published = getPulseDisplayDateSource(article);
  const schemaMarkup =
    getPulseSchemaMarkup(article) ??
    (published
      ? newsArticleSchema({
          title: article.title,
          description: truncateDescription(article.summary ?? article.title, 300),
          url: canonicalUrl(articlePath),
          image: DEFAULT_OG_IMAGE,
          datePublished: new Date(published).toISOString(),
          section: config.label,
          tags: [config.label],
          author: 'organization',
          speakableSelectors: article.summary ? ['h1', '.pulse-summary'] : ['h1'],
        })
      : null);
  const [pulseLatest, neighbours] = await Promise.all([
    getLatestArticlePerCategory(),
    getPulseNeighbours(pulseSlug, articleSlug),
  ]);

  return (
    <>
      <PulseHeader />
      <main className="pulse-page pulse-article-page">

          <div className="pulse-article-toolbar">
            <Link href={`/pulse/${pulseSlug}`} className="pulse-back-button">
              ← View All {config.label} Articles
            </Link>
          </div>

        <div className="pulse-container">

        <div className="pulse-article-proper">

         
          <Breadcrumbs
            items={[
              { name: `${config.label} Pulse`, href: `/pulse/${pulseSlug}` },
              { name: article.title, href: articlePath },
            ]}
          />
          {breadcrumbDate ? <p className="pulse-crumb-date">{breadcrumbDate}</p> : null}
          <h1>{article.title}</h1>
          <AiNotice scope="article" />
          {article.summary ? <p className="pulse-summary">{article.summary}</p> : null}
          {article.body && isHtmlFragment(article.body) ? (
            <article
              className="pulse-body pulse-body--html"
              dangerouslySetInnerHTML={{ __html: sanitizeArticleHtml(article.body) }}
            />
          ) : article.body ? (
            <article className="pulse-body">{article.body}</article>
          ) : null}
          <nav className="pulse-article-nav" aria-label={`More ${config.label} Pulse articles`}>
            {neighbours.newer || neighbours.older ? (
              <div className="pulse-article-nav-adjacent">
                {neighbours.newer ? (
                  <Link
                    href={`/pulse/${pulseSlug}/${neighbours.newer.articleSlug}`}
                    className="pulse-article-nav-link pulse-article-nav-link--newer"
                    rel="prev"
                  >
                    <span className="pulse-article-nav-label">← Newer</span>
                    <span>{neighbours.newer.title}</span>
                  </Link>
                ) : null}
                {neighbours.older ? (
                  <Link
                    href={`/pulse/${pulseSlug}/${neighbours.older.articleSlug}`}
                    className="pulse-article-nav-link pulse-article-nav-link--older"
                    rel="next"
                  >
                    <span className="pulse-article-nav-label">Older →</span>
                    <span>{neighbours.older.title}</span>
                  </Link>
                ) : null}
              </div>
            ) : null}
            {neighbours.related.length > 0 ? (
              <>
                <h2 className="pulse-article-nav-heading">More in {config.label} Pulse</h2>
                <ul className="pulse-article-nav-list">
                  {neighbours.related.map((link) => (
                    <li key={link.articleSlug}>
                      <Link href={`/pulse/${pulseSlug}/${link.articleSlug}`}>{link.title}</Link>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <Link href={`/pulse/${pulseSlug}`} className="pulse-article-nav-all">
              All {config.label} Pulse articles →
            </Link>
          </nav>
          {schemaMarkup ? (
            <script
              type="application/ld+json"
              dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaMarkup).replace(/</g, '\\u003c') }}
            />
          ) : null}
        </div>

      
        <div className="pulse-article-sidebar-content">
            <PulseHighlights latestByCategory={pulseLatest} />
        </div>


        </div>

      </main>
    </>
  );
}
