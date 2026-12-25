import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchFromFinnhub, fetchFromNewsApi } from '@/lib/news-providers';

const fetchMock = vi.fn();
const story = { datetime: 1_798_000_000, headline: 'Truce holds', source: 'Reuters', summary: '', url: 'https://r.com/1' };
const ok = () => new Response(JSON.stringify([story]));
const gatewayTimeout = () => new Response('<!DOCTYPE html><title>504</title>', { status: 504 });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function settle<T>(promise: Promise<T>): Promise<T | Error> {
  const settled = promise.catch((e: Error) => e);
  await vi.runAllTimersAsync();
  return settled;
}

describe('news providers', () => {
  it('retries a 504 and returns the second response', async () => {
    fetchMock.mockResolvedValueOnce(gatewayTimeout()).mockResolvedValueOnce(ok());
    const result = await settle(fetchFromFinnhub('SECRET'));
    expect(result).toMatchObject([{ title: 'Truce holds', source: 'Reuters' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a timeout and passes an abort signal', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('x', 'TimeoutError')).mockResolvedValueOnce(ok());
    expect(await settle(fetchFromFinnhub('SECRET'))).toHaveLength(1);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('gives up after two attempts with a short error: no HTML, no key', async () => {
    fetchMock.mockImplementation(async () => gatewayTimeout());
    const err = (await settle(fetchFromFinnhub('SECRET'))) as Error;
    expect(err.message).toBe('Finnhub error 504');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not leak the key from a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed https://x?token=SECRET'));
    const err = (await settle(fetchFromFinnhub('SECRET'))) as Error;
    expect(err.message).toBe('Finnhub request failed');
  });

  it('never retries a 429', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: 'error', message: 'Too many requests' }), { status: 429 }),
    );
    const err = (await settle(fetchFromNewsApi('SECRET', 'q'))) as Error;
    expect(err.message).toBe('NewsAPI error 429: Too many requests');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
