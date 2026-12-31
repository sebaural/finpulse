import { describe, expect, it } from 'vitest';
import { pulseQualityIssues } from '@/lib/pulse-quality';

const words = (n: number) => 'Havana '.repeat(n);
const out = (analysis: string) => ({
  topicAnalysis: `${words(120)}${analysis}`,
  perspectives: ['A', 'B', 'C'].map((title) => ({ title, text: words(120) })),
  macroNarrative1: words(120),
  macroNarrative2: words(120),
});
const primary = 'US strikes shipyard in Havana.';
const context = 'President Díaz-Canel said Cuba "will not kneel before the empire".';

describe('Pulse quote checks', () => {
  it('accepts a quote found in the background stories', () => {
    const text = 'Díaz-Canel said Cuba "will not kneel before the empire".';
    expect(pulseQualityIssues(out(text), primary, `${primary}\n${context}`)).toEqual([]);
  });
  it('rejects an invented quote from an unnamed lawmaker', () => {
    const issues = pulseQualityIssues(out("'This is a clear abuse of power,' said one Democratic lawmaker."), primary, context);
    expect(issues.join()).toContain('not in the sources');
    expect(issues.join()).toContain('unnamed speaker');
  });
});
