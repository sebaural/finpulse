import { Resend } from 'resend';
import { getRedis } from '@/lib/redis';

export type AlertPipeline = 'overview' | 'pulse' | 'topics' | 'briefings' | 'macro';

// Briefings (geopolitics/markets/tech) and Macro Landscape run on Claude, not
// RunPod — on 2026-12-16/17 they failed for two days on an exhausted Anthropic
// credit balance and nobody was told.
const CLAUDE_PIPELINES: ReadonlySet<AlertPipeline> = new Set(['briefings', 'macro']);

// QStash failure-callback body.
export interface QstashFailurePayload {
  status?: number;
  body?: string; // base64 of the failed endpoint's response body
  sourceUrl?: string;
  sourceMessageId?: string;
  retried?: number;
  dlqId?: string;
}

function decodeBase64(value: string | undefined): string {
  if (!value) return '';
  try {
    return Buffer.from(value, 'base64').toString('utf8');
  } catch {
    return value;
  }
}

// Builds the human-readable alert line; the process routes put the real
// cause in `reason` of their 500 response.
export function describeFailure(payload: QstashFailurePayload): string {
  const response = decodeBase64(payload.body);
  let reason = response;
  try {
    const parsed = JSON.parse(response) as { reason?: string; error?: string };
    reason = parsed.reason ?? parsed.error ?? response;
  } catch {
    // not JSON, keep raw text
  }
  let path = payload.sourceUrl ?? 'unknown';
  try {
    path = new URL(path).pathname;
  } catch {
    // keep as is
  }
  return [
    `endpoint: ${path}`,
    `status: ${payload.status ?? 'unknown'}`,
    `retried: ${payload.retried ?? 'unknown'}`,
    `messageId: ${payload.sourceMessageId ?? 'unknown'}`,
    `reason: ${reason.slice(0, 500) || 'n/a'}`,
  ].join('\n');
}

const DEDUPE_TTL_SECONDS = 24 * 60 * 60;

// Maps a QStash target URL (…/api/{pipeline}/process) to its pipeline.
export function pipelineFromUrl(url: string | undefined): AlertPipeline | null {
  if (!url) return null;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url;
  }
  const m = path.match(/\/api\/(overview|pulse|topics)\/(process|generate)\b/);
  return m ? (m[1] as AlertPipeline) : null;
}

async function runpodHealthSnapshot(): Promise<string> {
  const id = process.env.RUNPOD_ENDPOINT_ID;
  if (!id || !process.env.RUNPOD_API_KEY) return 'RunPod health: env not set';
  try {
    const res = await fetch(`https://api.runpod.ai/v2/${id}/health`, {
      headers: { Authorization: `Bearer ${process.env.RUNPOD_API_KEY}` },
      signal: AbortSignal.timeout(5000),
    });
    return `RunPod health (${res.status}): ${(await res.text()).slice(0, 500)}`;
  } catch (err) {
    return `RunPod health: request failed (${err instanceof Error ? err.message : String(err)})`;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/**
 * Emails at most one alert per pipeline per UTC day (Redis-deduped), so a
 * day where every job fails produces one email, not one per QStash message.
 * Never throws: alerting must not break the request that triggered it.
 * Returns whether an email was sent.
 */
export async function sendPipelineAlert(pipeline: AlertPipeline, detail: string): Promise<boolean> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const redis = getRedis();
    if (redis) {
      const first = await redis
        .set(`alert:${pipeline}:${day}`, '1', { nx: true, ex: DEDUPE_TTL_SECONDS })
        .catch((err) => {
          console.error('[pipeline-alert] redis dedupe failed, sending anyway', err);
          return 'OK';
        });
      if (first === null) {
        console.log(`[pipeline-alert] ${pipeline} already alerted for ${day}: ${detail}`);
        return false;
      }
    }

    const apiKey = process.env.RESEND_API_KEY;
    const to = process.env.ALERT_EMAIL_TO ?? process.env.TO_EMAIL;
    if (!apiKey || !to || !process.env.FROM_EMAIL) {
      console.error(`[pipeline-alert] email not configured; ${pipeline} failure: ${detail}`);
      return false;
    }

    const onClaude = CLAUDE_PIPELINES.has(pipeline);
    const health = onClaude ? 'Runs on the Anthropic API (Claude), not RunPod.' : await runpodHealthSnapshot();
    await new Resend(apiKey).emails.send({
      from: `MacroStance Alerts <${process.env.FROM_EMAIL}>`,
      to,
      subject: `[Alert] ${pipeline} generation failed — ${day}`,
      html: `
        <h2>${pipeline} generation failed</h2>
        <p>A ${pipeline} job failed (further failures today are not emailed).</p>
        <p><strong>Detail:</strong></p>
        <pre>${escapeHtml(detail)}</pre>
        <p><strong>${escapeHtml(health)}</strong></p>
        <p>${
          onClaude
            ? 'If the detail lists provider errors, a news source (NewsAPI or Finnhub) was down or out of quota. ' +
              'Otherwise check the Anthropic console (credit balance, API key) and the Vercel logs.'
            : 'Check the QStash DLQ and the RunPod dashboard (workers, GPU availability, balance).'
        }</p>
      `,
    });
    console.log(`[pipeline-alert] sent ${pipeline} alert: ${detail}`);
    return true;
  } catch (err) {
    console.error('[pipeline-alert] failed to send alert', err);
    return false;
  }
}
