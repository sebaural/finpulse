import { describe, expect, it } from 'vitest';
import { unnamedQuoteAttribution, unsupportedFigures, unsupportedQuotes } from '@/lib/grounding';

describe('unsupportedFigures', () => {
  const source = 'Russia launched around 55 missiles and 1,350 drones. Yields hit 4.25%.';
  it('flags figures the sources never mention', () => {
    expect(unsupportedFigures('Brent rose to $92 as 55 missiles fell; losses reached 37%.', source)).toEqual(['92', '37%']);
  });
  it('accepts reported figures however they are punctuated', () => {
    expect(unsupportedFigures('Some 1350 drones and a 4.25 percent yield.', source)).toEqual([]);
  });
  it('ignores years, calendar days, terms and single digits', () => {
    expect(unsupportedFigures('On December 28, 2026, 10-year yields and 3 states; by 15 January.', source)).toEqual([]);
  });
});

describe('unsupportedQuotes', () => {
  const source = 'Cuba “will not kneel before the empire”, President Díaz-Canel says.';
  it('flags an invented quote in either quote style', () => {
    expect(unsupportedQuotes("'This is a clear example of overreach,' said one lawmaker.", source)).toHaveLength(1);
    expect(unsupportedQuotes('He said "we will respond with force tomorrow".', source)).toHaveLength(1);
  });
  it('accepts a quote from the sources', () => {
    expect(unsupportedQuotes('Díaz-Canel said Cuba "will not kneel before the empire."', source)).toEqual([]);
  });
  it('is not confused by apostrophes or short scare quotes', () => {
    expect(unsupportedQuotes("Trump's strike and China's plans aren't linked; the states' aims differ, it's said. A 'power play' followed.", source)).toEqual([]);
  });
});

describe('unnamedQuoteAttribution', () => {
  it('catches the pattern published on 2026-12-28', () => {
    expect(unnamedQuoteAttribution("'We need accountability,' said one Democratic lawmaker.")).toContain('lawmaker');
    expect(unnamedQuoteAttribution("'We are concerned,' said a spokesperson for the community.")).toContain('spokesperson');
  });
  it('allows named speakers', () => {
    expect(unnamedQuoteAttribution("'We need accountability,' said Senator Jane Doe.")).toBeNull();
  });
});
