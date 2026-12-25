import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchBriefingSources, fetchRssStories } = vi.hoisted(() => ({
  fetchBriefingSources: vi.fn(),
  fetchRssStories: vi.fn(),
}));
vi.mock('@/lib/news-providers', () => ({ fetchBriefingSources }));
vi.mock('@/lib/overview-ingest', () => ({ fetchRssStories }));
vi.mock('@/lib/pulse-ingest', () => ({ PULSE_RSS_FEEDS: [] }));
vi.mock('@/lib/db', () => ({ getPrisma: vi.fn() }));

import { fetchTopGeopoliticsArticles, isGeopoliticsStory } from '@/lib/geopolitics-service';
import { selectImportantArticles } from '@/lib/summary-pipeline';
import { detectImportance } from '@/services/news';

const art = (title: string, hour: number) => ({
  title,
  url: `https://example.com/${encodeURIComponent(title)}`,
  source: 'Reuters',
  publishedAt: `2026-12-25T${String(hour).padStart(2, '0')}:00:00.000Z`,
});

beforeEach(() => {
  fetchBriefingSources.mockReset();
  fetchRssStories.mockReset().mockResolvedValue([]);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('isGeopoliticsStory', () => {
  it('matches real Dec 2026 headlines and skips finance ones', () => {
    expect(isGeopoliticsStory('Ukraine and Russia trade blame as Christmas truce begins')).toBe(true);
    expect(isGeopoliticsStory('Pakistani airstrike in Afghanistan kills 12')).toBe(true);
    expect(isGeopoliticsStory('Dollar heads for best year since 2022 on Fed rate outlook')).toBe(false);
    expect(isGeopoliticsStory('Coupon deals for the new year')).toBe(false);
  });
});

describe('fetchTopGeopoliticsArticles', () => {
  it('ranks geopolitics stories ahead of newer finance ones, without RSS when there are enough', async () => {
    fetchBriefingSources.mockResolvedValue({
      errors: [],
      articles: [
        art('Dollar gains on Fed bets', 12),
        art('Truce begins', 1),
        art('Missile intercepted', 3),
        art('Troops withdraw', 2),
        art('NATO meets', 4),
      ],
    });
    const titles = (await fetchTopGeopoliticsArticles()).map((a) => a.title);
    expect(titles).toEqual([
      'NATO meets', 'Missile intercepted', 'Troops withdraw', 'Truce begins', 'Dollar gains on Fed bets',
    ]);
    expect(fetchRssStories).not.toHaveBeenCalled();
  });

  it('uses RSS when both APIs are down', async () => {
    fetchBriefingSources.mockResolvedValue({ errors: ['NewsAPI error 429', 'Finnhub error 504'], articles: [] });
    fetchRssStories.mockResolvedValue([
      { title: 'Ceasefire holds', url: 'https://bbc.com/1', source: 'BBC', publishedAt: new Date(), snippet: 's' },
    ]);
    expect(await fetchTopGeopoliticsArticles()).toMatchObject([{ title: 'Ceasefire holds', source: 'BBC' }]);
  });

  it('names the failed providers when nothing is usable', async () => {
    fetchBriefingSources.mockResolvedValue({ errors: ['NewsAPI error 429', 'Finnhub error 504'], articles: [] });
    await expect(fetchTopGeopoliticsArticles()).rejects.toThrow(
      'Provider errors: NewsAPI error 429; Finnhub error 504.',
    );
  });
});

describe('selectImportantArticles without isPrimary (markets, tech)', () => {
  it('keeps the newest "important" stories only', () => {
    const picked = selectImportantArticles(
      [art('Truce begins', 9), art('CPI rises', 1), art('Fed holds', 5)],
      detectImportance,
      'markets',
    );
    expect(picked.map((a) => a.title)).toEqual(['Fed holds', 'CPI rises']);
  });
});
