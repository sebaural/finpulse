// src/app/authors/[slug]/page.tsx

import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import Breadcrumbs from '@/components/Breadcrumbs/Breadcrumbs';
import SiteHeader from '@/components/SiteHeader';
import { listTopicArticles } from '@/lib/topics-service';
import { truncateDescription } from '@/lib/stripMarkdown';
import {
  buildMetadata,
  jsonLd,
  getAuthorBySlug,
  profilePageSchema,
  sebastianPereiraSchema,
  AUTHOR_SEBASTIAN_SLUG,
} from '@/lib/seo';
import './authors.css';

export const revalidate = 3600;

interface Props {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams() {
  return [{ slug: AUTHOR_SEBASTIAN_SLUG }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const author = getAuthorBySlug(slug);
  if (!author) return { title: 'Author not found' };

  return buildMetadata({
    title: `${author.name} — ${author.jobTitle}`,
    description: author.bio,
    path: `/authors/${author.slug}`,
  });
}

type ArchiveSection = 'geopolitics' | 'markets' | 'tech';
const SECTION_LABEL: Record<ArchiveSection, string> = {
  geopolitics: 'Geopolitics',
  markets: 'Markets',
  tech: 'Technology',
};

function formatDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export default async function AuthorPage({ params }: Props) {
  const { slug } = await params;
  const author = getAuthorBySlug(slug);
  if (!author) notFound();

  const archive = (await listTopicArticles(1, 12)).articles;

  const profileGraph = profilePageSchema(author, sebastianPereiraSchema());

  return (
    <>
      <SiteHeader />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(profileGraph) }}
      />

      <main className="author-profile">
        <Breadcrumbs items={[{ name: author.name, href: `/authors/${author.slug}` }]} />
        <header className="author-profile-hero">
          <div className="author-profile-avatar">
            {author.avatarUrl ? (
              <Image
                src={author.avatarUrl}
                alt={author.name}
                width={96}
                height={96}
                priority
                className="author-profile-avatar-img"
              />
            ) : (
              <span className="author-profile-initials" aria-hidden="true">
                {author.initials}
              </span>
            )}
          </div>
          <div className="author-profile-meta">
            <div className="author-profile-headrow">
              <h1 className="author-profile-name">{author.name}</h1>
            </div>
            <p className="author-profile-title">{author.jobTitle}</p>
            <p className="author-profile-bio">{author.bio}</p>
            {author.linkedInUrl ? (
              <a
                href={author.linkedInUrl}
                target="_blank"
                rel="noopener noreferrer me author"
                className="author-profile-link"
              >
                LinkedIn profile →
              </a>
            ) : null}
          </div>
        </header>

        {archive.length > 0 ? (
          <section className="author-archive" aria-labelledby="author-archive-heading">
            <h2 id="author-archive-heading" className="author-archive-heading">
              Recent Briefings
            </h2>
            <div className="author-archive-grid">
              {archive.map((item) => (
                <article
                  key={`${item.vertical}-${item.slug}`}
                  className="author-archive-card"
                >
                  <div className="author-archive-card-meta">
                    <span className="author-archive-badge">
                      {SECTION_LABEL[item.vertical]}
                    </span>
                    <time className="author-archive-date" dateTime={item.date}>
                      {formatDate(item.date)}
                    </time>
                  </div>
                  <a
                    className="author-archive-card-title"
                    href={`/topics/${item.topic.slug}/${item.slug}`}
                  >
                    {item.title}
                  </a>
                  <p className="author-archive-card-excerpt">
                    {truncateDescription(item.summary, 130)}
                  </p>
                </article>
              ))}
            </div>
          </section>
        ) : null}
      </main>
    </>
  );
}
