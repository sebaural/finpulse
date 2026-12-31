import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const table = () => ({ findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() });
  return {
    create: vi.fn(),
    prisma: {
      geopoliticsArticle: table(),
      marketsArticle: table(),
      techArticle: table(),
      pulseArticle: table(),
      topic: { findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn(), create: vi.fn() },
    },
  };
});
vi.mock('@/lib/db', () => ({ getPrisma: () => h.prisma }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: h.create };
  },
}));
vi.mock('@/lib/summary-pipeline', async (orig) => ({
  ...(await orig<typeof import('@/lib/summary-pipeline')>()),
  getTopicChoices: vi.fn().mockResolvedValue([]),
  resolveUniqueSlug: vi.fn(async (slug: string) => slug),
  upsertTopic: vi.fn().mockResolvedValue('topic-1'),
}));

import { buildDeepDivePrompt, generateDeepDive, saveDeepDive } from '@/lib/deep-dive-service';
import { deepDiveIssues, type DeepDiveDraft } from '@/lib/deep-dive-quality';
import { upsertTopic } from '@/lib/summary-pipeline';
import type { EventCluster } from '@/lib/deep-dive-select';

const lead = {
  title: 'Houthis attack Saudi ports and Riyadh power station',
  url: 'https://reuters.com/a',
  source: 'Reuters',
  publishedAt: new Date('2026-12-30T10:00:00Z'),
  snippet: 'Yemen said 55 drones hit Jeddah. Spokesman Yahya Saree said "we will answer every strike".',
};
const story: EventCluster = { lead, stories: [lead], outlets: 2, vertical: 'geopolitics' };
const source = `${lead.title} ${lead.snippet}`;

const prose = 'The Houthis struck Saudi ports, Riyadh and Jeddah, Yemen and Yahya Saree said, and Reuters reported it. ';
const draft = (over: Partial<DeepDiveDraft> = {}, extra = ''): DeepDiveDraft => ({
  title: 'Houthis Strike Saudi Ports',
  slug: 'houthis-strike-saudi-ports',
  summary: `INTRODUCTION\n\n${prose.repeat(20)}${extra}\n\nHISTORICAL CONTEXT\n\na\n\nPRIMARY STAKEHOLDERS\n\nb\n\nECONOMIC IMPLICATIONS\n\nc\n\nFUTURE PROJECTIONS\n\nBEST CASE: d`,
  keyPoints: ['One.', 'Two.', 'Three.'],
  region: 'Middle East',
  tags: ['Yemen'],
  topic: { name: 'Red Sea', slug: 'red-sea' },
  ...over,
});
const reply = (d: unknown) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(d) }] });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ANTHROPIC_API_KEY', 'test');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const t of [h.prisma.geopoliticsArticle, h.prisma.marketsArticle, h.prisma.techArticle]) {
    t.findMany.mockResolvedValue([]);
    const row = async ({ data, where }: { data: object; where?: { id: string } }) => ({
      id: where?.id ?? 'new', ...data, topic: { slug: 'red-sea' },
    });
    t.create.mockImplementation(row);
    t.update.mockImplementation(row);
  }
  vi.mocked(upsertTopic).mockResolvedValue('topic-1');
});

describe('deepDiveIssues', () => {
  it('passes a complete, grounded draft', () => {
    expect(deepDiveIssues(draft({}, 'Some 55 drones were used. Saree said "we will answer every strike".'), source)).toEqual([]);
  });
  it.each([
    ['figures', 'Oil rose to $92 a barrel.', 'figures not in the sources: 92'],
    ['quotes', 'He said "this war ends only on our terms".', 'quotes not in the sources'],
    ['unnamed groups', 'Analysts say this is serious.', 'someone unnamed'],
  ])('rejects invented %s', (_n, extra, expected) => {
    expect(deepDiveIssues(draft({}, extra), source).join()).toContain(expected);
  });
  it('rejects a draft without a topic or a section', () => {
    expect(deepDiveIssues({ ...draft(), topic: undefined }, source)).toEqual(['"topic" is missing']);
    expect(deepDiveIssues(draft({ summary: prose.repeat(30) }), source).join()).toContain('missing section(s)');
  });
});

describe('generateDeepDive', () => {
  it('retries once, telling the model what was wrong', async () => {
    h.create.mockResolvedValueOnce(reply(draft({}, 'Oil hit $92.'))).mockResolvedValueOnce(reply(draft()));
    await expect(generateDeepDive(story)).resolves.toMatchObject({ slug: 'houthis-strike-saudi-ports' });
    expect(h.create.mock.calls[1][0].messages[0].content).toContain('figures not in the sources: 92');
  });
  it('throws after the second rejection, so nothing is published and the alert fires', async () => {
    h.create.mockResolvedValue(reply(draft({}, 'Oil hit $92.')));
    await expect(generateDeepDive(story)).rejects.toThrow('quality gate');
    expect(h.create).toHaveBeenCalledTimes(2);
  });
  it('shows the model the reports it is checked against', () => {
    expect(buildDeepDivePrompt(story, '')).toContain(lead.snippet);
  });
});

describe('saveDeepDive', () => {
  it('creates in the story section and returns the topic URL', async () => {
    const saved = await saveDeepDive(story, draft(), '2026-12-30');
    expect(saved.url).toBe('/topics/red-sea/houthis-strike-saudi-ports');
    expect(h.prisma.geopoliticsArticle.create.mock.calls[0][0].data.sourceArticles[0].kind).toBe('deep-dive');
  });
  it("updates today's article on a re-run, even in another section, keeping its slug", async () => {
    h.prisma.techArticle.findMany.mockResolvedValue([{ id: 'x', slug: 'first-slug' }]);
    const saved = await saveDeepDive(story, draft(), '2026-12-30');
    expect(saved).toMatchObject({ id: 'x', vertical: 'tech', slug: 'first-slug' });
    expect(h.prisma.geopoliticsArticle.create).not.toHaveBeenCalled();
  });
  it('refuses to save without a topic', async () => {
    vi.mocked(upsertTopic).mockResolvedValue(null);
    await expect(saveDeepDive(story, draft(), '2026-12-30')).rejects.toThrow('topic');
    expect(h.prisma.geopoliticsArticle.create).not.toHaveBeenCalled();
  });
});
