import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn().mockResolvedValue({ data: { id: 'x' } });
const redisSet = vi.fn();

vi.mock('resend', () => ({
  Resend: vi.fn(function Resend() {
    return { emails: { send } };
  }),
}));
vi.mock('@/lib/redis', () => ({ getRedis: () => ({ set: redisSet }) }));

import { describeFailure, pipelineFromUrl, sendPipelineAlert } from '@/lib/pipeline-alert';

describe('pipelineFromUrl', () => {
  it('maps process and generate endpoints', () => {
    expect(pipelineFromUrl('https://x.vercel.app/api/pulse/process')).toBe('pulse');
    expect(pipelineFromUrl('https://x.vercel.app/api/overview/process')).toBe('overview');
    expect(pipelineFromUrl('https://x.vercel.app/api/topics/process')).toBe('topics');
    expect(pipelineFromUrl('/api/overview/generate')).toBe('overview');
    expect(pipelineFromUrl('https://x.vercel.app/api/macro/generate')).toBeNull();
    expect(pipelineFromUrl(undefined)).toBeNull();
  });
});

describe('describeFailure', () => {
  it('decodes the base64 response body and surfaces `reason`', () => {
    const body = Buffer.from(
      JSON.stringify({ error: 'Processing failed', reason: 'RunPod job abc expired in queue' }),
    ).toString('base64');
    const text = describeFailure({
      status: 500,
      body,
      sourceUrl: 'https://x.vercel.app/api/pulse/process',
      retried: 3,
      sourceMessageId: 'msg_1',
    });
    expect(text).toContain('endpoint: /api/pulse/process');
    expect(text).toContain('status: 500');
    expect(text).toContain('reason: RunPod job abc expired in queue');
  });

  it('falls back to the raw body when it is not JSON', () => {
    const text = describeFailure({ body: Buffer.from('Gateway Timeout').toString('base64') });
    expect(text).toContain('reason: Gateway Timeout');
  });
});

describe('sendPipelineAlert', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('FROM_EMAIL', 'alerts@example.com');
    vi.stubEnv('TO_EMAIL', 'ops@example.com');
    vi.stubEnv('RUNPOD_ENDPOINT_ID', '');
    send.mockClear();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sends the first alert of the day', async () => {
    redisSet.mockResolvedValueOnce('OK');
    expect(await sendPipelineAlert('pulse', 'boom')).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].subject).toContain('pulse generation failed');
    expect(redisSet.mock.calls[0][0]).toMatch(/^alert:pulse:\d{4}-\d{2}-\d{2}$/);
  });

  it('dedupes later alerts for the same pipeline and day', async () => {
    redisSet.mockResolvedValueOnce(null);
    expect(await sendPipelineAlert('pulse', 'boom again')).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('still sends when Redis errors', async () => {
    redisSet.mockRejectedValueOnce(new Error('redis down'));
    expect(await sendPipelineAlert('overview', 'boom')).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('points Claude-pipeline alerts at the Anthropic console, not RunPod', async () => {
    redisSet.mockResolvedValueOnce('OK');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await sendPipelineAlert('briefings', 'credit balance is too low')).toBe(true);
    const html = send.mock.calls[0][0].html as string;
    expect(html).toContain('Anthropic console');
    expect(html).not.toContain('RunPod dashboard');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('never throws when sending fails', async () => {
    redisSet.mockResolvedValueOnce('OK');
    send.mockRejectedValueOnce(new Error('resend down'));
    expect(await sendPipelineAlert('topics', 'boom')).toBe(false);
  });
});
