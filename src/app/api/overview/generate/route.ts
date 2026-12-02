import { NextRequest, NextResponse } from 'next/server';
import { enqueueDailyClusters } from '@/lib/overview-service';
import { sendPipelineAlert } from '@/lib/pipeline-alert';
import { isCronAuthorized, isCronPaused } from '@/server/cron';

export const maxDuration = 60;

async function handle(req: NextRequest) {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (isCronPaused()) {
    return NextResponse.json({ paused: true, until: process.env.CRON_PAUSE_UNTIL });
  }

  try {
    const result = await enqueueDailyClusters();
    // Nothing enqueued means no Overview today; the QStash failure callback
    // can't see this case, so alert from here.
    if (result.enqueued === 0) {
      await sendPipelineAlert(
        'overview',
        `endpoint: /api/overview/generate\nreason: 0 clusters enqueued (${result.failed} publish failures)`,
      );
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error('[overview/generate] failed:', err);
    await sendPipelineAlert('overview', `endpoint: /api/overview/generate\nreason: ${reason}`);
    return NextResponse.json({ error: 'Pipeline failed', details: reason }, { status: 500 });
  }
}

// Vercel Cron uses GET; POST stays for manual triggers (curl, Postman, etc.).
export const GET = handle;
export const POST = handle;
