import Link from 'next/link';
import { PULSE_CATEGORIES } from '@/lib/pulse-categories';
import type { PulseArticle, PulseSlug } from '@/types/pulse';
import './pulse.css';

// Matches the homepage News Pulse buttons (HomeClient.tsx). Display-only:
// PULSE_CATEGORIES key order also drives cron processing order, so don't reorder it.
const DISPLAY_ORDER: PulseSlug[] = ['politics', 'economy', 'technology', 'information'];

interface PulseHighlightsProps {
  latestByCategory: Record<PulseSlug, PulseArticle | null>;
}

export function PulseHighlights({ latestByCategory }: PulseHighlightsProps) {
  return (
    <section aria-label="Latest Pulse Updates" className="pulse-highlights widget">
      <h2 className="widget-title">News Pulse</h2>
      <div className="pulse-highlights-grid">
        {DISPLAY_ORDER.map((slug) => PULSE_CATEGORIES[slug]).map((config) => {
          const article = latestByCategory[config.pulseSlug];
          const href = article
            ? `/pulse/${config.pulseSlug}/${article.articleSlug}`
            : `/pulse/${config.pulseSlug}`;
          return (
            <Link
              key={config.pulseSlug}
              href={href}
              className="pulse-highlight-card"
            >
              <span className="pulse-highlight-label">{config.label}</span>
              <span className="pulse-highlight-title">{article ? article.title : 'No updates yet'}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
