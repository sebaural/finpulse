import { NextRequest, NextResponse } from 'next/server';
import { enqueuePulseCategories } from '@/lib/pulse-service';
import { sendPipelineAlert } from '@/lib/pipeline-alert';
import { isCronAuthorized, isCronPaused, runCronPipeline } from '@/server/cron';

// Daily cron entry point: ingests the Pulse news feeds, sorts stories into the
// 4 categories, and enqueues one QStash job per category to
// /api/pulse/process, where the actual RunPod generation happens (see
// pulse-service.ts). This route itself only does feed I/O and QStash publishes.
export const maxDuration = 300;

async function handle(req: NextRequest) {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (isCronPaused()) {
    return NextResponse.json({ paused: true, until: process.env.CRON_PAUSE_UNTIL });
  }

  return runCronPipeline(async () => {
    try {
      const result = await enqueuePulseCategories();
      // Categories that failed for a reason other than "no fresh sources" lose
      // today's article without ever reaching QStash, so alert from here.
      const failed = Object.entries(result).filter(
        ([, r]) => !r.enqueued && r.reason !== 'no fresh sources',
      );
      if (failed.length > 0) {
        await sendPipelineAlert(
          'pulse',
          `endpoint: /api/pulse/generate\nreason: not enqueued — ${failed
            .map(([slug, r]) => `${slug}: ${r.reason}`)
            .join(', ')}`,
        );
      }
      return result;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await sendPipelineAlert('pulse', `endpoint: /api/pulse/generate\nreason: ${reason}`);
      throw err;
    }
  });
}

export const GET = handle;
export const POST = handle;
