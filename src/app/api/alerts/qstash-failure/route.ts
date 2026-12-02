import { NextResponse } from 'next/server';
import { Receiver } from '@upstash/qstash';
import {
  describeFailure,
  pipelineFromUrl,
  sendPipelineAlert,
  type QstashFailurePayload,
} from '@/lib/pipeline-alert';

// QStash failure callback: called once a overview/pulse/topics process message
// has exhausted its retries (wired via `failureCallback` at publish time).
const receiver = new Receiver({
  currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY!,
  nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY!,
});

export async function POST(req: Request) {
  const body = await req.text();
  const signature = req.headers.get('upstash-signature') ?? '';

  const isValid = await receiver.verify({ signature, body }).catch(() => false);
  if (!isValid) {
    return NextResponse.json({ error: 'Invalid QStash signature' }, { status: 401 });
  }

  // Always 200 from here on: a failing alert must not make QStash retry the callback.
  try {
    const payload = JSON.parse(body) as QstashFailurePayload;
    const pipeline = pipelineFromUrl(payload.sourceUrl);
    const detail = describeFailure(payload);
    console.error(`[alerts/qstash-failure] ${pipeline ?? 'unknown'} job failed:\n${detail}`);
    if (pipeline) await sendPipelineAlert(pipeline, detail);
  } catch (err) {
    console.error('[alerts/qstash-failure] could not handle callback', err);
  }
  return NextResponse.json({ ok: true });
}
