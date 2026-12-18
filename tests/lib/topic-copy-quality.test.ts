import { describe, expect, it } from 'vitest';
import { checkTopicCopySubstance } from '@/lib/topic-copy-quality';
import {
  buildTopicCopyMessages,
  checkTopicCopyDistinct,
  factSheet,
  parseTopicCopy,
  repairTopicCopy,
} from '@/lib/summary-pipeline';
import nvidia from '../fixtures/topic-copy-nvidia-filler.json';

// Published 2026-12 /topics/semiconductor-industry/nvidia-earnings-ai-capex-durability:
// the vague Llama copy behind "Crawled – currently not indexed".
const nvidiaSource = [nvidia.dailyTitle, nvidia.dailySummary, ...nvidia.dailyKeyPoints].join('\n');

const source =
  'Treasury sanctions Iranian oil trustees in London. On Dec 3 the US Treasury designated ' +
  'three London-based trustees linked to Sepehr Energy, which moved 12 million barrels to ' +
  'Chinese refiners. The EU said it would align its own list, while India paused purchases ' +
  'from Iranian cargoes. Brent rose 2.4% to $78.\n- 2026-11-28: EU weighs Russia LNG ban';

const grounded = {
  topicTitle: 'London Trustee Designations Push Iran Oil Enforcement Into Europe',
  topicSummary:
    'WHAT CHANGED\n\nOn Dec 3 Treasury designated three London trustees tied to Sepehr Energy, ' +
    'a network that moved 12 million barrels to Chinese refiners. Brent climbed 2.4% to $78.\n\n' +
    'HOW WE GOT HERE\n\nThe November 28 briefing showed Brussels debating a Russia LNG ban. ' +
    'Washington has since pulled London into its Iran campaign, and India paused Iranian cargoes.\n\n' +
    'SIGNALS TO WATCH\n\nWhether the EU aligns its list with Treasury, and whether Indian refiners ' +
    'return to Iranian supply once the designations bed in.',
  topicKeyPoints: ['Enforcement now reaches intermediaries in allied financial centres.'],
};

describe('checkTopicCopySubstance', () => {
  it('rejects the published Nvidia filler copy', () => {
    const report = checkTopicCopySubstance(
      { topicTitle: nvidia.topicTitle, topicSummary: nvidia.topicSummary, topicKeyPoints: nvidia.topicKeyPoints },
      nvidiaSource,
      'Semiconductor Industry',
    );
    expect(report.ok).toBe(false);
    expect(report.issues.join(' ')).toMatch(/will be closely watched/);
    expect(report.issues.join(' ')).toMatch(/ability to withstand/);
  });

  it('passes grounded, specific copy', () => {
    const report = checkTopicCopySubstance(grounded, source, 'US Sanctions Policy');
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('flags figures that are not in the input, but not calendar days or years', () => {
    const report = checkTopicCopySubstance(
      { ...grounded, topicKeyPoints: ['Brent could reach $95 by March 2027, as flagged on November 28.'] },
      source,
      'US Sanctions Policy',
    );
    expect(report.issues).toEqual(['numbers not in the input: 95']);
  });

  it('flags copy that names nothing from the input', () => {
    const report = checkTopicCopySubstance(
      {
        topicTitle: 'Pressure Builds',
        topicSummary: 'WHAT CHANGED\n\nPressure is building across markets as policy shifts continue.',
        topicKeyPoints: ['Policy matters.'],
      },
      source,
      'US Sanctions Policy',
    );
    expect(report.ok).toBe(false);
    expect(report.issues[0]).toMatch(/^names only 0 specifics/);
  });

  it('flags repeated sentence openers and topic-name padding', () => {
    const s = 'Semiconductor Industry growth continues for Sepehr Energy in London today. ';
    const report = checkTopicCopySubstance(
      { ...grounded, topicSummary: grounded.topicSummary + ' ' + s.repeat(4) },
      source,
      'Semiconductor Industry',
    );
    expect(report.issues.some((i) => /sentences open with "semiconductor industry growth"/.test(i))).toBe(true);
    expect(report.issues.some((i) => /repeats "Semiconductor Industry" 4 times/.test(i))).toBe(true);
  });
});

describe('buildTopicCopyMessages', () => {
  it('gives the model the briefing facts and bans the filler', () => {
    const [, user] = buildTopicCopyMessages({
      vertical: 'geopolitics',
      topicName: 'US Sanctions Policy',
      title: 'Treasury sanctions Iranian oil trustees',
      summary: 'On Dec 3 the US Treasury designated three London-based trustees.',
      keyPoints: ['India paused purchases.'],
      earlierBlock: '- 2026-11-28: EU weighs Russia LNG ban',
    });
    expect(user.content).toContain('FACTS from today');
    // Note form, not the daily prose (verbatim prose got paraphrased past the 3% overlap gate).
    expect(user.content).toContain('* Dec 3 US Treasury designated three London-based trustees');
    expect(user.content).not.toContain('On Dec 3 the US Treasury designated');
    expect(user.content).toContain('will be closely watched');
    expect(user.content).not.toContain('do NOT copy or paraphrase');
  });
});

describe('factSheet', () => {
  it('drops function words and keeps names and figures', () => {
    expect(
      factSheet(['The Fed signalled a hike in January. Brent rose 2.4% to $78 after the news.', 'India paused purchases.']),
    ).toEqual(['Fed signalled hike January', 'Brent rose 2.4% $78 news', 'India paused purchases']);
  });
});

describe('checkTopicCopyDistinct', () => {
  const daily = {
    title: 'Treasury sanctions Iranian oil trustees',
    summary:
      'Global supply chains for advanced chips remain concentrated in Taiwan and the Netherlands, creating a critical vulnerability.',
    keyPoints: ['India paused purchases.'],
  };

  it('lists the copied phrases when the overlap is too high', () => {
    const report = checkTopicCopyDistinct(
      {
        topicTitle: 'Chip Chokepoints Become a Security Question',
        topicSummary:
          'WHAT CHANGED\n\nAnalysts note that global supply chains for advanced chips remain concentrated in Taiwan and the Netherlands today.',
        topicKeyPoints: ['Allies will diversify fabs.'],
      },
      daily,
    );
    expect(report.ok).toBe(false);
    expect(report.copiedPhrases).toEqual([
      'global supply chains for advanced chips remain concentrated in taiwan and the netherlands',
    ]);
  });

  it('passes own-words copy with no copied phrases', () => {
    const report = checkTopicCopyDistinct(
      {
        topicTitle: 'Chip Chokepoints Become a Security Question',
        topicSummary: 'WHAT CHANGED\n\nTwo small economies now host most leading-edge fabrication, which worries planners.',
        topicKeyPoints: ['Allies will diversify fabs.'],
      },
      daily,
    );
    expect(report.ok).toBe(true);
    expect(report.copiedPhrases).toEqual([]);
  });
});

describe('repairTopicCopy', () => {
  const daily = {
    summary: 'Global supply chains for advanced chips remain concentrated in Taiwan and the Netherlands, creating a critical vulnerability.',
    keyPoints: ['India paused purchases.'],
  };
  const filler = (n: number) =>
    Array.from({ length: n }, (_, i) => `Planners in Tokyo reviewed fab plan number ${i} with suppliers from Osaka and Kyoto this week.`).join(' ');

  it('drops only the copied and filler sentences', () => {
    const copy = {
      topicTitle: 'Chip Chokepoints Become a Security Question',
      topicSummary:
        `WHAT CHANGED\n\n${filler(8)} Global supply chains for advanced chips remain concentrated in Taiwan and the Netherlands now.\n\n` +
        `HOW WE GOT HERE\n\n${filler(4)}\n\nSIGNALS TO WATCH\n\nExport rules will be closely watched. ${filler(4)}`,
      topicKeyPoints: ['Allies diversify fabs.', 'Japan funds Rapidus.', 'Export rules will be crucial.', 'Dutch tools stay scarce.'],
    };
    const out = repairTopicCopy(copy, daily)!;
    expect(out).not.toBeNull();
    expect(out.topicSummary).not.toMatch(/supply chains for advanced chips/i);
    expect(out.topicSummary).not.toMatch(/closely watched/);
    expect(out.topicSummary).toContain('HOW WE GOT HERE');
    expect(out.topicKeyPoints).toEqual(['Allies diversify fabs.', 'Japan funds Rapidus.', 'Dutch tools stay scarce.']);
  });

  it('returns null when too little prose is left', () => {
    const copy = {
      topicTitle: 'Chip Chokepoints',
      topicSummary: `WHAT CHANGED\n\n${filler(2)}\n\nHOW WE GOT HERE\n\n${filler(1)}`,
      topicKeyPoints: ['A.', 'B.', 'C.'],
    };
    expect(repairTopicCopy(copy, daily)).toBeNull();
  });
});

describe('parseTopicCopy', () => {
  it('recovers output truncated before the closing brace', () => {
    const raw =
      '{"topicTitle": "Chip Chokepoints", "topicSummary": "WHAT CHANGED\\n\\nTokyo moved first. Osaka followed.\\n\\n' +
      'HOW WE GOT HERE\\n\\nKyoto waited.", "topicKeyPoints": ["Allies diversify fabs.", "Japan funds Rap';
    const out = parseTopicCopy(raw)!;
    expect(out).not.toBeNull();
    expect(out.topicKeyPoints).toEqual(['Allies diversify fabs.']);
    expect(out.topicSummary).toContain('HOW WE GOT HERE');
  });
});
