import { NextRequest, NextResponse } from 'next/server';
import { getMarketsSummaryArticles, runDailyMarketsPipeline } from '@/lib/markets-service';
import { getSummaryArticles as getGeopoliticsArticles, runDailyGeopoliticsPipeline } from '@/lib/geopolitics-service';
import { getTechSummaryArticles, runDailyTechPipeline } from '@/lib/tech-service';
import { hasPosted, markPosted } from '@/lib/dedup';
import { generateTweet } from '@/lib/claude';
import { sendPipelineAlert, type AlertPipeline } from '@/lib/pipeline-alert';
import { postTweet } from '@/lib/twitter';
import { X_SECTIONS, type XBriefing, type XCronResult, type XPosterSection } from '@/types';

export function isCronAuthorized(req: NextRequest): boolean {
  if (process.env.NODE_ENV === 'development') return true;

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return false;

  const authHeader = req.headers.get('authorization') ?? '';
  return authHeader === `Bearer ${cronSecret}`;
}

// Lets an operator pause every cron pipeline by setting CRON_PAUSE_UNTIL to an
// ISO-8601 timestamp in Vercel's project env vars — no redeploy needed to
// pause or resume, since process.env is read live on every invocation.
export function isCronPaused(): boolean {
  const pauseUntil = process.env.CRON_PAUSE_UNTIL;
  if (!pauseUntil) return false;

  const until = Date.parse(pauseUntil);
  return !Number.isNaN(until) && Date.now() < until;
}

export async function runCronPipeline<T>(
  pipeline: () => Promise<T>,
  alert?: AlertPipeline,
): Promise<NextResponse<{ success: true; article: T } | { error: string; details?: string }>> {
  try {
    const article = await pipeline();
    return NextResponse.json({ success: true, article });
  } catch (err) {
    const details = err instanceof Error ? err.message : String(err);
    console.error('[runCronPipeline] pipeline failed:', err);
    if (alert) await sendPipelineAlert(alert, `reason: ${details.slice(0, 500)}`);
    return NextResponse.json({ error: 'Pipeline failed', details }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// Unified daily content generation pipeline
// ---------------------------------------------------------------------------
//
// Runs all three summary-generation pipelines sequentially (one at a time) so a
// single cron job replaces the three previously-separate ones. Each section is
// fault-isolated: if one throws, the others still run and a partial result is
// returned. The three pipelines each return their own SummaryArticle shape, so
// the article type is a union of their return types.

type ContentSection = 'geopolitics' | 'markets' | 'tech';

type GeneratedArticle =
  | Awaited<ReturnType<typeof runDailyGeopoliticsPipeline>>
  | Awaited<ReturnType<typeof runDailyMarketsPipeline>>
  | Awaited<ReturnType<typeof runDailyTechPipeline>>;

export type ContentCronResult =
  | { section: ContentSection; success: true; article: GeneratedArticle }
  | { section: ContentSection; success: false; error: string };

// A section takes 40-80s and the route is killed at 300s, so don't start a retry
// later than this.
const SECTION_RETRY_CUTOFF_MS = 200_000;

export async function runDailyContentPipelines(): Promise<ContentCronResult[]> {
  const pipelines: { section: ContentSection; run: () => Promise<GeneratedArticle> }[] = [
    { section: 'geopolitics', run: runDailyGeopoliticsPipeline },
    { section: 'markets',     run: runDailyMarketsPipeline },
    { section: 'tech',        run: runDailyTechPipeline },
    // NOTE: Macro Landscape is NOT part of this unified pipeline — it has its
    // own dedicated cron (`/api/macro/generate`, M–F 9am EST) in vercel.json,
    // because it self-sources via live web search on its own schedule.
    //
    // NOTE: Daily Overview is ALSO not part of this unified pipeline, for a
    // different reason — its own dedicated cron (`/api/overview/generate`,
    // vercel.json) only enqueues jobs to QStash and returns immediately; the
    // actual RunPod generation happens later, one cluster per invocation, in
    // `/api/overview/process`. That fan-out exists specifically to keep each
    // RunPod round-trip inside its own maxDuration=60 budget. Folding it into
    // this sequential, await-until-done loop would either block this route on
    // up to 8 RunPod calls, or misreport success before any article exists.
    //
    // NOTE: Pulse is ALSO not part of this unified pipeline — it has its own
    // dedicated cron (`/api/pulse/generate`) in vercel.json, fired twice daily
    // (13:00 and 14:00 UTC, ?group=1/?group=2) so its 4 categories can run
    // sequentially — each category's prompt sees topics already generated
    // earlier the same day and avoids cross-category duplicates — without
    // blowing Hobby's 300s maxDuration cap. See PULSE_GROUPS in
    // pulse-service.ts for why it's split into two invocations.
  ];

  const startedAt = Date.now();
  const runSection = async ({ section, run }: (typeof pipelines)[number]): Promise<ContentCronResult> => {
    try {
      return { section, success: true, article: await run() };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.error(`[content-cron] [${section}] ${error}`);
      return { section, success: false, error };
    }
  };

  const results: ContentCronResult[] = [];
  for (const pipeline of pipelines) results.push(await runSection(pipeline)); // sequential

  // News providers sometimes fail for just the first minute after 15:00 UTC, so
  // give each failed section one more go now that the others are done.
  for (const [i, pipeline] of pipelines.entries()) {
    if (results[i].success) continue;
    if (Date.now() - startedAt >= SECTION_RETRY_CUTOFF_MS) {
      console.warn(`[content-cron] [${pipeline.section}] no time left to retry`);
      continue;
    }
    console.log(`[content-cron] [${pipeline.section}] retrying`);
    results[i] = await runSection(pipeline);
  }

  const failed = results.filter((r) => !r.success);
  if (failed.length) {
    await sendPipelineAlert(
      'briefings',
      `endpoint: /api/cron/generate\n` +
        failed.map((r) => `${r.section}: ${(r.error ?? '').slice(0, 300)}`).join('\n'),
    );
  }
  return results;
}

// ---------------------------------------------------------------------------
// X Auto-Poster pipeline
// ---------------------------------------------------------------------------

const SITE_URL = 'https://macrostance.com';

export async function getLatestBriefing(section: XPosterSection): Promise<XBriefing | null> {
  let articles: { title: string; slug: string; summary: string; keyPoints: string[]; date: string }[];

  if (section === 'markets') {
    articles = await getMarketsSummaryArticles(1);
  } else if (section === 'geopolitics') {
    articles = await getGeopoliticsArticles(1);
  } else {
    articles = await getTechSummaryArticles(1);
  }

  const article = articles[0];
  if (!article) return null;

  return {
    section,
    title:    article.title,
    url:      `${SITE_URL}/${section}/${article.slug}`,
    date:     article.date,
    bodyText: article.summary + '\n' + article.keyPoints.join('. '),
  };
}

export async function runXPosterPipeline(): Promise<XCronResult[]> {
  return Promise.all(
    X_SECTIONS.map(async ({ section }): Promise<XCronResult> => {
      const ts = new Date().toISOString();
      try {
        const briefing = await getLatestBriefing(section);
        if (!briefing) {
          return { section, success: false, error: 'No articles found' };
        }

        const alreadyPosted = await hasPosted(section, briefing.url);
        if (alreadyPosted) {
          return { section, success: true, skipped: true };
        }

        const tweetText = await generateTweet(briefing);
        const result = await postTweet(tweetText); // TEXT ONLY

        if (result.success) {
          await markPosted(section, briefing.url);
          return { section, success: true, tweetId: result.tweetId };
        }
        return { section, success: false, error: result.error };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        console.error(`[x-poster] [${section}] ${ts} ${error}`);
        return { section, success: false, error };
      }
    }),
  );
}
