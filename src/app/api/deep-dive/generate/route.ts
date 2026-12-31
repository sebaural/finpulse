// src/app/api/deep-dive/generate/route.ts
//
// Writes the daily Deep-Dive (see src/lib/deep-dive-service.ts).
//
// Called by:
//   • Vercel Cron (GET, daily at 15:00 UTC), authenticated via CRON_SECRET
//   • Manual POST (e.g. curl), same CRON_SECRET auth
//   • Local dev GET (no secret required when NODE_ENV=development)

import { NextRequest, NextResponse } from 'next/server';
import { runDailyDeepDive } from '@/lib/deep-dive-service';
import { isCronAuthorized, isCronPaused, runCronPipeline } from '@/server/cron';

// Fetching sources plus up to two Claude calls.
export const maxDuration = 300;

async function handle(req: NextRequest) {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (isCronPaused()) {
    return NextResponse.json({ paused: true, until: process.env.CRON_PAUSE_UNTIL });
  }
  return runCronPipeline(runDailyDeepDive, 'deep-dive');
}

export { handle as GET, handle as POST };
