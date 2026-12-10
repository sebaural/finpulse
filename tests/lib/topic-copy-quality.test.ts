import { describe, expect, it } from 'vitest';
import { checkTopicCopySubstance } from '@/lib/topic-copy-quality';
import { buildTopicCopyMessages } from '@/lib/summary-pipeline';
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
    expect(user.content).toContain('On Dec 3 the US Treasury designated three London-based trustees.');
    expect(user.content).toContain('will be closely watched');
    expect(user.content).not.toContain('do NOT copy or paraphrase');
  });
});
