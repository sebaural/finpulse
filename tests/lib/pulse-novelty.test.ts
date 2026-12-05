import { describe, expect, it } from 'vitest';
import {
  buildNoveltyIndex,
  pickNovelCluster,
  pulseEventTokens,
  RELATED_THRESHOLD,
  REPEAT_THRESHOLD,
  type PulseHistoryItem,
} from '@/lib/pulse-novelty';

const item = (
  articleSlug: string,
  title: string,
  sourceTitle: string,
  topic: string | null = null,
): PulseHistoryItem => ({
  pulseSlug: 'information',
  articleSlug,
  title,
  summary: null,
  topic,
  sourceTitle,
  publishedAt: new Date('2026-11-20T00:00:00Z'),
});

// Real pulse_articles rows (Nov 2026) plus background beat coverage, so the
// IDF weighting sees "russia"/"ukraine"/"fed" as common the way production does.
const history: PulseHistoryItem[] = [
  item(
    'estonian-arson-attack-attribution',
    'Estonia PM Cites Russia in Arson Attack, NATO Reinforces Eastern Flank',
    'Estonian PM says Russia behind arson attack on defence firm',
  ),
  item(
    'sudan-drone-strike-ethiopian-border',
    "41 killed in Sudan drone strike near Ethiopian border, rights group says",
    '41 killed in Sudan drone strike near Ethiopian border, rights group says',
  ),
  item(
    'french-borrowing-costs-surge',
    'French borrowing costs hit 24-year high amid civil unrest and budget fears',
    'French borrowing costs hit 24-year high as civil unrest and budget fears spread',
  ),
  item(
    'russia-sanctions-pause-ukraine-war',
    "Trump's pause on Russia sanctions sparks Ukraine war escalation fears",
    'Trump pauses new Russia sanctions',
  ),
  item('ukraine-starlink-disruption', 'Ukraine troops hit by Starlink disruption', 'Starlink outage hits Ukraine front'),
  item('fed-rate-hike-inflation', "Fed's Waller Suggests Half-Point Rate Hike to Combat Inflation", 'Waller backs bigger Fed hike'),
  item('putin-trump-meeting-ukraine-war', 'Putin and Trump set meeting on Ukraine war', 'Putin, Trump to meet over Ukraine'),
  item('nepal-economic-foreign-policy-shift', 'Nepal shifts economic and foreign policy', 'Nepal policy shift'),
];

describe('pulseEventTokens', () => {
  it('drops boilerplate, folds accents and stems plurals', () => {
    const t = pulseEventTokens('Flávio Bolsonaro Sparks Global Debate as Drones Strike');
    expect(t).toEqual(new Set(['flavio', 'bolsonaro', 'drone', 'strike']));
  });
});

describe('novelty index', () => {
  const index = buildNoveltyIndex(history);

  it('flags same-event coverage from a new outlet as a repeat', () => {
    expect(
      index.score("Estonia Says Arson at Defense Company Was 'Deliberate' Attack by Russia").score,
    ).toBeGreaterThanOrEqual(RELATED_THRESHOLD);
    const sudan = index.score('Drone Strike Kills More Than 150 in Abyei in Sudan’s Civil War');
    expect(sudan.match?.articleSlug).toBe('sudan-drone-strike-ethiopian-border');
    expect(sudan.score).toBeGreaterThanOrEqual(RELATED_THRESHOLD);
    expect(
      index.score('French bond yields reach 24-year high amidst unrest and budget fears').score,
    ).toBeGreaterThanOrEqual(REPEAT_THRESHOLD);
  });

  it('leaves unrelated stories on the same beat novel', () => {
    expect(index.score('Russia arrests Japanese journalist on spying charges').score).toBeLessThan(
      RELATED_THRESHOLD,
    );
    expect(index.score('Chalmers says global economic turmoil will drive budget cuts').score).toBeLessThan(
      RELATED_THRESHOLD,
    );
  });

  it('counts picks added during the run', () => {
    const run = buildNoveltyIndex([]);
    run.add(item('', 'Brazil runoff: Lula defeats Bolsonaro', 'Lula defeats Bolsonaro in Brazil runoff'));
    expect(run.score('Bolsonaro rejects Lula runoff win in Brazil').score).toBeGreaterThanOrEqual(
      REPEAT_THRESHOLD,
    );
  });
});

describe('pickNovelCluster', () => {
  const index = buildNoveltyIndex(history);
  const id = (h: string) => h;

  it('passes over a repeat for the next-ranked novel cluster', () => {
    const pick = pickNovelCluster(
      ['French bond yields reach 24-year high amidst unrest and budget fears', 'Japan snap election called for December'],
      id,
      index,
    )!;
    expect(pick.cluster).toBe('Japan snap election called for December');
    expect(pick.previous).toBeNull();
    expect(pick.skipped).toHaveLength(1);
    expect(pick.rest).toContain('French bond yields reach 24-year high amidst unrest and budget fears');
  });

  it('keeps the top repeat as a follow-up when nothing nearby is novel', () => {
    const pick = pickNovelCluster(['French bond yields reach 24-year high amidst unrest and budget fears'], id, index)!;
    expect(pick.previous?.articleSlug).toBe('french-borrowing-costs-surge');
    expect(pick.skipped).toHaveLength(0);
  });

  it('returns null with no candidates', () => {
    expect(pickNovelCluster([], id, index)).toBeNull();
  });
});

// 2026-12-04: the Huang Senate hearing (politics) slipped through as novel
// (0.23) a day after "Nvidia CEO to testify publicly…" — different words for
// the same event ("Senate hearing" vs "lawmakers … testimony").
describe('same event in different vocabulary', () => {
  const nvidiaSaga: PulseHistoryItem[] = [
    ...history,
    {
      ...item(
        'nvidia-ceo-testimony-controversy',
        'Nvidia CEO to testify publicly after lawmakers criticize earlier evidence',
        'First Thing: Jensen Huang to give public testimony after lawmakers criticise earlier evidence',
      ),
      pulseSlug: 'politics',
      summary:
        'Jensen Huang, the reinstated CEO of Nvidia, will testify publicly for the first time since being embroiled in an international espionage scandal. Lawmakers have criticized his earlier testimony.',
    },
    item(
      'nvidia-ceo-return-ai-talent',
      "Nvidia CEO Jensen Huang's return sparks debate on US-China AI talent competition",
      "Jensen Huang's Nvidia return shows the U.S.-China AI race is about more than chips",
    ),
  ];
  const sagaIndex = buildNoveltyIndex(nvidiaSaga);

  it('folds hearing/testimony and senate/lawmakers together', () => {
    const tokens = pulseEventTokens('Senate hearing grilled lawmakers testify');
    expect([...tokens].sort()).toEqual(['congress', 'testimony']);
  });

  it('flags the hearing headline as a repeat of the testimony article', () => {
    const s = sagaIndex.score('Jensen Huang Senate hearing exposes Republicans’ growing rift with Trump');
    expect(s.match?.articleSlug).toBe('nvidia-ceo-testimony-controversy');
    expect(s.score).toBeGreaterThanOrEqual(REPEAT_THRESHOLD);
  });

  it('scores a cluster by its most repeat-like member headline', () => {
    const clusters = [
      { title: 'Republicans break ranks in heated session', also: ['Senators grill Nvidia’s Jensen Huang at testimony'] },
      { title: 'Ethiopia backs plans for Prime Minister Abiy to become president', also: [] },
    ];
    const pick = pickNovelCluster(clusters, (c) => c.title, sagaIndex, (c) => c.also);
    expect(pick?.cluster.title).toMatch(/Ethiopia/);
    expect(pick?.skipped[0].match?.articleSlug).toBe('nvidia-ceo-testimony-controversy');
  });
});
