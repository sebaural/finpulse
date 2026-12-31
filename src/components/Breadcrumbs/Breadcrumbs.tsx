import Link from 'next/link';
import { breadcrumbSchema, canonicalUrl, jsonLd } from '@/lib/seo';
import './Breadcrumbs.css';

export interface Crumb {
  name: string;
  /** Site path, e.g. "/markets". */
  href: string;
}

/**
 * Visible trail plus matching BreadcrumbList markup. "Home" is added; the last
 * item is the current page. Render it as the last element of the page, so it
 * sits just above the footer.
 */
export default function Breadcrumbs({ items }: { items: Crumb[] }) {
  const trail = [{ name: 'Home', href: '/' }, ...items];
  const schema = breadcrumbSchema(
    trail.map(({ name, href }) => ({ name, url: canonicalUrl(href) })),
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(schema) }} />
      <nav className="site-crumbs" aria-label="Breadcrumb">
        <ol>
          {trail.map(({ name, href }, i) => (
            <li key={href}>
              {i === trail.length - 1 ? (
                <span aria-current="page">{name}</span>
              ) : (
                <Link href={href}>{name}</Link>
              )}
            </li>
          ))}
        </ol>
      </nav>
    </>
  );
}
