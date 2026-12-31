// src/lib/deep-dive-select.ts
//
// Picks the one story a Deep-Dive is written about: groups the day's headlines
// by event, keeps those on a MacroStance beat, and prefers the event most
// outlets cover that hasn't been written about recently. Pure (no DB/network).

import { isExcludedSource, categorizeStory, pulseSourceKey } from '@/lib/pulse-ingest';
import { outletKey, type RawStory } from '@/lib/overview-ingest';
import {
  buildNoveltyIndex,
  pulseEventTokens,
  REPEAT_THRESHOLD,
  type PulseHistoryItem,
} from '@/lib/pulse-novelty';
import type { BriefingVertical } from '@/lib/summary-pipeline';

export interface EventCluster {
  lead: RawStory;
  /** Lead first, then one story per other outlet, then the rest. */
  stories: RawStory[];
  outlets: number;
  vertical: BriefingVertical;
}

const MIN_OUTLETS = 2;
const MAX_SOURCES = 8;
// Headlines about one event rarely share half their words across outlets (the
// Overview/Pulse clustering rule), but they do share its rare names and places.
// Calibrated on the 2026-12-30 feeds.
const SAME_EVENT_SCORE = 0.35;
const MIN_SHARED_TOKENS = 3;
const MIN_TITLE_TOKENS = 3; // drops "Here's the latest."

const GEOPOLITICS_STORY =
  /\b(sanction(s|ed)?|ceasefire|truce|treaty|invasion|coup|nato|military|troops|missiles?|air ?strikes?|drones?|houthis?|hezbollah|hamas|militia|diplomacy|diplomatic|foreign (minister|policy)|united nations|security council|tariffs?|opec|nuclear|embassy|war)\b/i;

/** Which section a story belongs to, or null when it is off MacroStance's beats. */
export function storyVertical(story: RawStory): BriefingVertical | null {
  switch (categorizeStory(story)) {
    case 'economy':
      return 'markets';
    case 'technology':
      return 'tech';
    case 'information':
      return 'geopolitics';
    case 'politics':
      // Domestic politics isn't a beat of its own; international politics is.
      return GEOPOLITICS_STORY.test(`${story.title} ${story.snippet}`) ? 'geopolitics' : null;
    default:
      return null;
  }
}

function eventTokens(story: RawStory): Set<string> {
  const lead = story.snippet.split(/(?<=[.!?])\s+/)[0] ?? '';
  return pulseEventTokens(`${story.title} ${lead}`);
}

function orderSources(lead: RawStory, others: RawStory[]): RawStory[] {
  const seen = new Set([outletKey(lead)]);
  const first: RawStory[] = [];
  const extra: RawStory[] = [];
  for (const s of others) {
    const key = outletKey(s);
    if (seen.has(key)) extra.push(s);
    else {
      seen.add(key);
      first.push(s);
    }
  }
  return [lead, ...first, ...extra].slice(0, MAX_SOURCES);
}

/** Events covered by 2+ outlets, best covered first. Each story leads or joins one event. */
export function clusterEvents(input: RawStory[]): EventCluster[] {
  const seenUrls = new Set<string>();
  const stories = input.filter((s) => {
    if (!s.title.trim() || !s.url || isExcludedSource(s.url)) return false;
    if (Number.isNaN(s.publishedAt.getTime())) return false;
    if (pulseEventTokens(s.title).size < MIN_TITLE_TOKENS) return false;
    const key = pulseSourceKey(s.url);
    if (seenUrls.has(key)) return false;
    seenUrls.add(key);
    return true;
  });

  const tokens = stories.map(eventTokens);
  const df = new Map<string, number>();
  for (const set of tokens) for (const t of set) df.set(t, (df.get(t) ?? 0) + 1);
  const weight = (t: string) => Math.log((stories.length + 1) / (df.get(t) ?? 1));
  const total = tokens.map((set) => [...set].reduce((n, t) => n + weight(t), 0));

  const sameEvent = (i: number, j: number): boolean => {
    let shared = 0;
    let sharedWeight = 0;
    for (const t of tokens[i]) {
      if (!tokens[j].has(t)) continue;
      shared++;
      sharedWeight += weight(t);
    }
    return shared >= MIN_SHARED_TOKENS && sharedWeight / Math.min(total[i], total[j]) >= SAME_EVENT_SCORE;
  };

  const candidates = stories
    .map((lead, i) => {
      const others = stories.map((_, j) => j).filter((j) => j !== i && sameEvent(i, j));
      return { i, others, outlets: new Set([i, ...others].map((k) => outletKey(stories[k]))).size, lead };
    })
    .filter((c) => c.outlets >= MIN_OUTLETS)
    .sort(
      (a, b) =>
        b.outlets - a.outlets ||
        b.others.length - a.others.length ||
        b.lead.publishedAt.getTime() - a.lead.publishedAt.getTime(),
    );

  const used = new Set<number>();
  const clusters: EventCluster[] = [];
  for (const c of candidates) {
    if (used.has(c.i)) continue;
    const members = c.others.filter((j) => !used.has(j));
    // One outlet's headline may miss every beat keyword another's hits.
    const vertical = [c.i, ...members].map((k) => storyVertical(stories[k])).find((v) => v !== null);
    if (!vertical) continue;
    const all = orderSources(c.lead, members.map((j) => stories[j]));
    const outlets = new Set(all.map(outletKey)).size;
    if (outlets < MIN_OUTLETS) continue;
    [c.i, ...members].forEach((k) => used.add(k));
    clusters.push({ lead: c.lead, stories: all, outlets, vertical });
  }
  return clusters.sort((a, b) => b.outlets - a.outlets);
}

/** Best-covered event that isn't a repeat of recent coverage, or null. */
export function selectDeepDiveStory(
  stories: RawStory[],
  history: PulseHistoryItem[],
): EventCluster | null {
  const novelty = buildNoveltyIndex(history);
  for (const cluster of clusterEvents(stories)) {
    const repeat = cluster.stories
      .map((s) => novelty.score(s.title))
      .find((m) => m.score >= REPEAT_THRESHOLD);
    if (!repeat) return cluster;
    console.log(
      `[deep-dive] skipped "${cluster.lead.title}": already covered by "${repeat.match?.title}" ` +
        `(overlap ${repeat.score.toFixed(2)})`,
    );
  }
  return null;
}
