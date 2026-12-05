import { NextResponse } from 'next/server';
import { Receiver } from '@upstash/qstash';
import { processPulseCategory } from '@/lib/pulse-service';

// RunPod cold starts (min workers=0) plus polling can take several minutes —
// see POLL_MAX_WAIT_MS in runpod.ts, which this must stay above.
export const maxDuration = 300;

const receiver = new Receiver({
  currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY!,
  nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY!,
});

export async function POST(req: Request) {
  const body = await req.text();
  const signature = req.headers.get('upstash-signature') ?? '';

  const isValid = await receiver.verify({ signature, body });
  if (!isValid) {
    console.error('[pulse/process] invalid QStash signature — check QSTASH_CURRENT_SIGNING_KEY/QSTASH_NEXT_SIGNING_KEY');
    return NextResponse.json({ error: 'Invalid QStash signature' }, { status: 401 });
  }

  try {
    // QStash sets Upstash-Retried (0 on the first delivery); retries sample
    // at a higher temperature so they don't replay the same failed output.
    const attempt = Number(req.headers.get('upstash-retried') ?? 0) || 0;
    const result = await processPulseCategory(JSON.parse(body), { attempt });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[pulse/process] failed:', err);
    // Non-2xx so QStash retries per its own retry policy
    // `reason` reaches the QStash DLQ and failure-callback alert.
    const reason = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    return NextResponse.json({ error: 'Processing failed', reason }, { status: 500 });
  }
}
