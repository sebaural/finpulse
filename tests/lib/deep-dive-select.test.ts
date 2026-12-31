import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clusterEvents, selectDeepDiveStory, storyVertical } from '@/lib/deep-dive-select';
import type { PulseHistoryItem } from '@/lib/pulse-novelty';

const story = (title: string, host: string, snippet = '') => ({
  title, snippet, source: host, url: `https://${host}/${encodeURIComponent(title)}`,
  publishedAt: new Date('2026-12-30T10:00:00Z'),
});
// Real 2026-12-30 headlines.
const houthi = [
  story("Yemen's Houthis say they attacked energy facilities across Saudi Arabia", 'reuters.com'),
  story('Yemen’s Houthis claim attacks on Saudi ports, airport and power station', 'theguardian.com'),
  story('Houthis say they attacked four Saudi sites after missile strikes on Yemen', 'nytimes.com'),
];
const google = [
  story('Google says attacker stole code of Gemini AI models in cyber breach', 'cnbc.com'),
  story("Google says attacker stole code of two Gemini AI models in data breach", 'reuters.com'),
];
const obituary = [
  story('Philomena Lee, whose search for her son inspired film, dies aged 93', 'theguardian.com'),
  story('Philomena Lee, whose search for son inspired film, dies', 'nytimes.com'),
];
const filler = ['Bakers in Lyon revive rye loaf', 'Wolves return to Alpine valley', 'Rail timetable changes in Osaka', 'Museum reopens in Lisbon']
  .map((t, i) => story(t, `site${i}.com`));
const all = [...filler, ...obituary, ...google, ...houthi];

const covered = (title: string): PulseHistoryItem => ({
  pulseSlug: 'geopolitics', articleSlug: 'x', title, summary: null, topic: null, sourceTitle: title, publishedAt: new Date(),
});

beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}));

describe('clusterEvents', () => {
  it('groups differently worded reports, ranks by outlets and drops off-beat events', () => {
    const c = clusterEvents(all);
    expect(c.map((x) => [x.vertical, x.outlets])).toEqual([['geopolitics', 3], ['tech', 2]]);
    expect(c[0].stories).toHaveLength(3);
  });
  it('does not treat one outlet repeating itself as corroboration', () => {
    const same = houthi.map((s, i) => ({ ...s, url: `https://reuters.com/${i}` }));
    expect(clusterEvents([...filler, ...same])).toEqual([]);
  });
});

describe('selectDeepDiveStory', () => {
  it('takes the best-covered event', () => {
    expect(selectDeepDiveStory(all, [])?.vertical).toBe('geopolitics');
  });
  it('moves on when that event was covered recently', () => {
    expect(selectDeepDiveStory(all, [covered(houthi[0].title)])?.vertical).toBe('tech');
  });
  it('returns null when every event is a repeat', () => {
    expect(selectDeepDiveStory(all, [covered(houthi[0].title), covered(google[0].title)])).toBeNull();
  });
});

describe('storyVertical', () => {
  it('maps beats to sections and skips domestic politics', () => {
    expect(storyVertical(story('Treasury yields fall as investors weigh inflation', 'a.com'))).toBe('markets');
    expect(storyVertical(story('Governor signs ballot bill after vote', 'a.com'))).toBeNull();
  });
});
