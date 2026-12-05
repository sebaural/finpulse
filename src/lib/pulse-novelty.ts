// src/lib/pulse-novelty.ts
//
// Keeps Pulse from writing the same event twice. Source dedup (pulse-service
// loadUsedSources) only blocks re-used URLs, but an ongoing story — a Taiwan
// Strait standoff, a budget fight, a CEO saga — arrives from new outlets every
// day, so a URL-fresh cluster can still be yesterday's article. This module
// scores each candidate cluster against the last two weeks of Pulse coverage
// (all categories) so selection can prefer a genuinely new event, and hand the
// model the earlier article when it does pick a continuation.
//
// Pure (no DB / network) so it is unit-testable; thresholds were calibrated on
// the production pulse_articles history (2026-11-29): same-event follow-ups
// score ~0.35-0.6, unrelated stories on the same beat mostly below 0.3.
// 2026-12-05: synonym folding + summary-lead fingerprints added after the
// Huang "Senate hearing" story (Dec 4) scored 0.23 against the previous day's
// "Nvidia CEO to testify … lawmakers" article; it now scores 0.54 (repeat).
// 60-day replay: repeats 4 → 6 (both real same-event pairs), follow-ups 21 → 26 of 170.

export interface PulseHistoryItem {
  pulseSlug: string;
  articleSlug: string;
  title: string;
  summary: string | null;
  topic: string | null;
  /** Headline of the story the article was written from (raw.sources[0]). */
  sourceTitle: string | null;
  publishedAt: Date;
}

export interface NoveltyMatch {
  score: number;
  match: PulseHistoryItem | null;
}

/** Window of past coverage a new article must not repeat. */
export const NOVELTY_WINDOW_DAYS = 14;
/** At or above: the same event — prefer another cluster if one is close in rank. */
export const REPEAT_THRESHOLD = 0.45;
/** At or above: a related storyline — write it as a follow-up to the match. */
export const RELATED_THRESHOLD = 0.3;
/** How far down the ranking selection may go to avoid a repeat. */
export const NOVELTY_LOOKAHEAD = 3;
const MIN_SHARED_TOKENS = 2;

// Function words plus the boilerplate an 8B headline (and wire copy) leans on;
// sharing "global", "debate" or "says" says nothing about being the same event.
const STOP_TOKENS = new Set(
  (
    'the a an and or for with from into onto over under across amid amidst after before during ' +
    'through about this that these those its their his her new say says said will would could ' +
    'may might can as at by of in on to is are was were be been has have had not but than then ' +
    'more most less while what why how who when where which us global strategic clash impact ' +
    'market debate tension concern fear push growing rising rise risk signal shift sparks spark ' +
    'update live first thing newsletter report reports according reuters amid week today ' +
    'expose exposes exposing reveal reveals highlight highlights warn warns warned urge urges higher lower'
  ).split(' '),
);

// Headline variants of the same thing: one outlet's "Senate hearing" is
// another's "lawmakers' testimony". Folded to one token so the overlap counts.
const SYNONYMS: Record<string, string> = Object.fromEntries(
  (
    'testimony:testify,testifie,testified,testifying,testimony,hearing,grilling,grilled,grill,deposition ' +
    'congress:congres,congressional,senate,senator,senators,lawmaker,legislator,legislature,parliament,parliamentary,mps ' +
    'ceo:ceo,boss,chief,executive ' +
    'ousted:oust,ousted,ouster,fired,sacked,resign,resigned,resignation,reinstate,reinstated,return ' +
    'spy:spy,spie,spying,espionage,spies ' +
    'strike:strike,strikes,attack,attacked,airstrike,bombing,bombed ' +
    'tariff:tariff,levy,levie,duty,duties ' +
    'ceasefire:ceasefire,truce,armistice ' +
    'election:election,vote,voter,ballot,poll,runoff,midterm'
  )
    .split(' ')
    .flatMap((group) => {
      const [canon, list] = group.split(':');
      return list.split(',').map((w) => [w, canon] as const);
    }),
);

function stem(token: string): string {
  return token.length > 4 && token.endsWith('s') && !token.endsWith('ss') ? token.slice(0, -1) : token;
}

/** Content tokens of a headline/topic/slug: lowercased, accent-folded, stemmed. */
export function pulseEventTokens(text: string): Set<string> {
  const normalized = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/<[^>]*>/g, ' ')
    .replace(/u\.s\./g, 'us');
  const out = new Set<string>();
  for (const raw of normalized.split(/[^a-z0-9]+/)) {
    if (raw.length < 3) continue;
    const stemmed = stem(raw);
    const token = SYNONYMS[raw] ?? SYNONYMS[stemmed] ?? stemmed;
    if (!STOP_TOKENS.has(raw) && !STOP_TOKENS.has(token)) out.add(token);
  }
  return out;
}

function historyFingerprints(item: PulseHistoryItem): Set<string>[] {
  const own = pulseEventTokens(
    [item.title, item.topic ?? '', item.articleSlug.replace(/-/g, ' ')].join(' '),
  );
  const prints = [own];
  if (item.sourceTitle) prints.push(pulseEventTokens(item.sourceTitle));
  // The summary's lead sentence names the actors the headline often elides
  // ("Nvidia CEO" vs "Jensen Huang … will testify").
  const lead = item.summary?.split(/(?<=[.!?])\s+/)[0];
  if (lead) prints.push(pulseEventTokens(lead));
  return prints;
}

export interface NoveltyIndex {
  /** How much of `headline`'s distinctive vocabulary an earlier article already covers (0-1). */
  score(headline: string): NoveltyMatch;
  /** Count an article chosen this run, so later categories don't pick the same event. */
  add(item: PulseHistoryItem): void;
}

/**
 * Builds a scorer over past coverage. Tokens are IDF-weighted across the
 * history window, so beat words that recur in every briefing (russia, fed,
 * rate, trump) count for little and names/places/specific nouns dominate.
 */
export function buildNoveltyIndex(history: PulseHistoryItem[]): NoveltyIndex {
  const entries = history.map((item) => ({ item, prints: historyFingerprints(item) }));
  const df = new Map<string, number>();
  const countDf = (prints: Set<string>[]) => {
    const union = new Set(prints.flatMap((p) => [...p]));
    for (const t of union) df.set(t, (df.get(t) ?? 0) + 1);
  };
  entries.forEach((e) => countDf(e.prints));

  const weight = (t: string) => Math.log((entries.length + 1) / ((df.get(t) ?? 0) + 1)) + 1;

  return {
    score(headline) {
      const tokens = pulseEventTokens(headline);
      let total = 0;
      for (const t of tokens) total += weight(t);
      if (total === 0) return { score: 0, match: null };

      let best: NoveltyMatch = { score: 0, match: null };
      for (const { item, prints } of entries) {
        for (const print of prints) {
          let shared = 0;
          let sharedWeight = 0;
          for (const t of tokens) {
            if (print.has(t)) {
              shared++;
              sharedWeight += weight(t);
            }
          }
          if (shared < MIN_SHARED_TOKENS) continue;
          const score = sharedWeight / total;
          if (score > best.score) best = { score, match: item };
        }
      }
      return best;
    },
    add(item) {
      const e = { item, prints: historyFingerprints(item) };
      entries.push(e);
      countDf(e.prints);
    },
  };
}

export interface NoveltyPick<C> {
  cluster: C;
  /** Clusters ranked after the pick (background context). */
  rest: C[];
  /** Earlier article this pick continues, when it is a related storyline. */
  previous: PulseHistoryItem | null;
  score: number;
  /** Higher-ranked clusters passed over as repeats. */
  skipped: { headline: string; score: number; match: PulseHistoryItem | null }[];
}

/**
 * Picks the best-ranked cluster that isn't a repeat of recent coverage,
 * looking at most NOVELTY_LOOKAHEAD places down so corroboration still drives
 * selection. When every nearby candidate is a repeat, the top one is kept and
 * written as a follow-up (previous set) — the category still publishes.
 */
export function pickNovelCluster<C>(
  ranked: C[],
  headlineOf: (c: C) => string,
  index: NoveltyIndex,
  // Other headlines for the same cluster (other outlets' takes on the event);
  // the cluster scores as its most repeat-like headline.
  alsoHeadlinesOf: (c: C) => string[] = () => [],
): NoveltyPick<C> | null {
  if (!ranked.length) return null;
  const window = ranked.slice(0, NOVELTY_LOOKAHEAD);
  const scored = window.map((cluster) => {
    let best = index.score(headlineOf(cluster));
    for (const h of alsoHeadlinesOf(cluster)) {
      const s = index.score(h);
      if (s.score > best.score) best = s;
    }
    return { cluster, ...best };
  });

  const chosenIdx = scored.findIndex((s) => s.score < REPEAT_THRESHOLD);
  const idx = chosenIdx === -1 ? 0 : chosenIdx;
  const chosen = scored[idx];

  return {
    cluster: chosen.cluster,
    rest: ranked.filter((c) => c !== chosen.cluster),
    previous: chosen.score >= RELATED_THRESHOLD ? chosen.match : null,
    score: chosen.score,
    skipped: scored
      .slice(0, idx)
      .map((s) => ({ headline: headlineOf(s.cluster), score: s.score, match: s.match })),
  };
}
