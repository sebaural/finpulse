import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { geo, markets, tech, alert } = vi.hoisted(() => ({
  geo: vi.fn(), markets: vi.fn(), tech: vi.fn(), alert: vi.fn(),
}));
vi.mock('@/lib/geopolitics-service', () => ({ runDailyGeopoliticsPipeline: geo, getSummaryArticles: vi.fn() }));
vi.mock('@/lib/markets-service', () => ({ runDailyMarketsPipeline: markets, getMarketsSummaryArticles: vi.fn() }));
vi.mock('@/lib/tech-service', () => ({ runDailyTechPipeline: tech, getTechSummaryArticles: vi.fn() }));
vi.mock('@/lib/pipeline-alert', () => ({ sendPipelineAlert: alert }));
vi.mock('@/lib/dedup', () => ({ hasPosted: vi.fn(), markPosted: vi.fn() }));
vi.mock('@/lib/claude', () => ({ generateTweet: vi.fn() }));
vi.mock('@/lib/twitter', () => ({ postTweet: vi.fn() }));

import { runDailyContentPipelines } from '@/server/cron';

beforeEach(() => {
  vi.useFakeTimers();
  for (const m of [geo, markets, tech]) m.mockReset().mockResolvedValue({ title: 'ok' });
  alert.mockReset();
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('runDailyContentPipelines', () => {
  it('retries a failed section after the others and sends no alert if it recovers', async () => {
    geo.mockRejectedValueOnce(new Error('Finnhub error 504'));
    const results = await runDailyContentPipelines();
    expect(results.map((r) => [r.section, r.success])).toEqual([
      ['geopolitics', true], ['markets', true], ['tech', true],
    ]);
    expect(geo).toHaveBeenCalledTimes(2);
    expect(markets).toHaveBeenCalledTimes(1);
    expect(geo.mock.invocationCallOrder[1]).toBeGreaterThan(tech.mock.invocationCallOrder[0]);
    expect(alert).not.toHaveBeenCalled();
  });

  it('alerts once when the retry fails too', async () => {
    geo.mockRejectedValue(new Error('Finnhub error 504'));
    await runDailyContentPipelines();
    expect(geo).toHaveBeenCalledTimes(2);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][1]).toContain('geopolitics: Finnhub error 504');
  });

  it('skips the retry when the function is running out of time', async () => {
    geo.mockRejectedValue(new Error('down'));
    tech.mockImplementation(async () => {
      vi.advanceTimersByTime(201_000);
      return { title: 'ok' };
    });
    await runDailyContentPipelines();
    expect(geo).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
  });
});
