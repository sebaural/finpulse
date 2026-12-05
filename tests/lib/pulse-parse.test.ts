import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePulseLlmOutput, pulseTemperature } from '@/lib/pulse-service';

vi.mock('@upstash/qstash', () => ({ Client: class {} }));

describe('parsePulseLlmOutput', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('accepts a 6-section reply with a missing comma between perspectives', () => {
    const raw = `{
  "title": "Senate grills Nvidia's Huang as Republicans break with Trump",
  "topic": "Huang Senate hearing",
  "slug": "huang-senate-hearing-republican-rift",
  "summary": "Republican senators grilled Jensen Huang.",
  "topicAnalysis": "Senators questioned Jensen Huang.",
  "perspectives": [
    {"title": "Republican hawks", "text": "They said "further investigation is warranted"."}
    {"title": "Trump loyalists", "text": "They defend the deal."},
    {"title": "Chip industry", "text": "It wants clarity."}
  ],
  "macroNarrative1": "One view.",
  "macroNarrative2": "Another view."
}`;
    const out = parsePulseLlmOutput(raw);
    expect(out.perspectives).toHaveLength(3);
    expect(out.perspectives[0].text).toContain('further investigation is warranted');
    expect(out.macroNarrative2).toBe('Another view.');
  });
});

describe('pulseTemperature', () => {
  it('rises per QStash retry and is capped', () => {
    expect(pulseTemperature(0)).toBeCloseTo(0.1);
    expect(pulseTemperature(1)).toBeCloseTo(0.35);
    expect(pulseTemperature(3)).toBeCloseTo(0.7);
    expect(pulseTemperature(NaN)).toBeCloseTo(0.1);
  });
});
