import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateWithRunpod } from '@/lib/runpod';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('generateWithRunpod', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fails fast when a queued job expires without a worker picking it up', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ id: 'job-1' })) // submit
      .mockResolvedValueOnce(json({ status: 'IN_QUEUE' }))
      .mockResolvedValueOnce(json({ status: 'IN_QUEUE' }))
      .mockResolvedValueOnce(new Response('not found', { status: 404 }));

    const p = generateWithRunpod([{ role: 'user', content: 'hi' }]);
    const assertion = expect(p).rejects.toThrow(/job-1 expired in queue \(never picked up/);
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('returns content once the job completes', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ id: 'job-2' }))
      .mockResolvedValueOnce(json({ status: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(
        json({ status: 'COMPLETED', output: [{ choices: [{ message: { content: '{"a":1}' } }] }] }),
      );

    const p = generateWithRunpod([{ role: 'user', content: 'hi' }]);
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBe('{"a":1}');
  });
});
