const RUNPOD_URL = `https://api.runpod.ai/v2/${process.env.RUNPOD_ENDPOINT_ID}/run`;
const STATUS_URL = (id: string) =>
  `https://api.runpod.ai/v2/${process.env.RUNPOD_ENDPOINT_ID}/status/${id}`;

// Single source of truth for the model name — also written to
// OverviewBlock.model in overview-service.ts so provenance stays accurate
// if this ever changes.
export const RUNPOD_MODEL = 'meta-llama/Llama-3.1-8B-Instruct';

// Poll budget: kept comfortably under maxDuration=300 on /api/overview/process
// (4m20s of polling, leaving ~40s headroom for submission retries, response
// handling, and the DB write in processCluster). RunPod cold starts (min
// workers=0, see note below) can take 60-180s, so the old 48s budget was
// timing out client-side on otherwise-healthy jobs.
const POLL_MAX_WAIT_MS = 4.5 * 60 * 1000 - 10_000; // 4m20s
const POLL_INTERVAL_START_MS = 2000;
const POLL_INTERVAL_MAX_MS = 10_000;
const POLL_INTERVAL_BACKOFF = 1.4;
// A run of consecutive poll failures (network blip, transient 5xx) shouldn't
// burn the whole budget silently, but one-off errors shouldn't kill the job
// either — bail out only once they stop looking transient.
const MAX_CONSECUTIVE_POLL_FAILURES = 5;

// RunPod's own job policy, sent at submission time. `ttl` is a hard wall-clock
// limit measured from SUBMISSION, not from when a worker picks the job up —
// it includes time spent queued waiting for a cold worker. Once it expires,
// RunPod deletes the job outright, and status polls for it return 404. Cold
// starts here (min workers=0) routinely take 60-180s, so ttl has to clear
// that plus generation time and stay aligned with POLL_MAX_WAIT_MS above —
// otherwise the client keeps polling a job RunPod already discarded. (This is
// what caused the "5x 404 in a row" incident: ttl was still 60_000, a
// leftover from the old 48s poll budget, so RunPod was killing jobs mid
// cold-start.) executionTimeoutMs is separate — it only bounds time once a
// worker actually starts running, so it can stay well under the ttl.
const JOB_TTL_MS = POLL_MAX_WAIT_MS - 5_000;
const JOB_EXECUTION_TIMEOUT_MS = 90_000;

// Extracts the first {...} JSON object from a string, tolerating preamble/fences
export function extractJson(raw: string): string {
  const fenceStripped = raw.replace(/```json\n?|\n?```/g, '').trim();
  const start = fenceStripped.indexOf('{');
  const end = fenceStripped.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('No JSON object found in model output');
  }
  return fenceStripped.slice(start, end + 1);
}

/**
 * Llama 8B routinely writes literal newlines/tabs inside JSON string values
 * (paragraph breaks), which strict JSON.parse rejects. Escape control
 * characters that occur inside string literals; leave the rest alone.
 */
export function escapeControlCharsInStrings(json: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of json) {
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
        continue;
      } else if (ch === '\r') {
        continue;
      } else if (ch === '\t') {
        out += '\\t';
        continue;
      } else if (ch < ' ') {
        continue;
      }
    } else if (ch === '"') {
      inString = true;
    }
    out += ch;
  }
  return out;
}

const WS = /\s/;

function nextNonWs(s: string, from: number): number {
  let j = from;
  while (j < s.length && WS.test(s[j])) j++;
  return j;
}

// Inside a string, is the `"` at position k-1 the real closing quote? Llama
// re-quotes source phrases with bare `"` ("called it "a mistake" today"), so a
// quote only closes the string when JSON structure follows it.
function isClosingQuote(s: string, k: number): boolean {
  const j = nextNonWs(s, k);
  if (j >= s.length) return true;
  const c = s[j];
  if (c === ':' || c === '}' || c === ']' || c === '"') return true;
  if (c === ',') {
    const j2 = nextNonWs(s, j + 1);
    return j2 >= s.length || /["{[\]}]/.test(s[j2]);
  }
  return false;
}

function dropTrailingComma(out: string[]): void {
  for (let k = out.length - 1; k >= 0; k--) {
    if (WS.test(out[k])) continue;
    if (out[k] === ',') out.splice(k, 1);
    return;
  }
}

/**
 * Best-effort structural repair of model JSON — the defects Llama 8B actually
 * produces: unescaped inner quotes, raw control chars in strings, missing
 * commas between values, trailing commas, a wrong/stray closing bracket, and
 * unclosed containers (truncation). `mismatch` picks how an unexpected closer
 * is treated: 'unwind' closes open containers up to its match, 'drop'
 * discards it. Callers validate the result with a schema, so a repair that
 * yields valid-but-wrong JSON is still caught there.
 */
export function repairModelJson(s: string, mismatch: 'unwind' | 'drop' = 'unwind'): string {
  const out: string[] = [];
  const stack: ('}' | ']')[] = [];
  let needComma = false;
  let i = 0;
  const n = s.length;

  while (i < n) {
    const ch = s[i];
    if (WS.test(ch)) {
      out.push(ch);
      i++;
      continue;
    }

    if (ch === '"') {
      let str = '"';
      i++;
      while (i < n) {
        const c = s[i];
        if (c === '\\') {
          str += c + (s[i + 1] ?? '');
          i += 2;
          continue;
        }
        if (c === '"') {
          i++;
          if (isClosingQuote(s, i)) break;
          str += '\\"';
          continue;
        }
        if (c === '\n') str += '\\n';
        else if (c === '\t') str += '\\t';
        else if (c >= ' ') str += c;
        i++;
      }
      const isKey = s[nextNonWs(s, i)] === ':';
      if (isKey && stack.at(-1) === ']') {
        // A key while an array is open: the model forgot the array's `]`.
        dropTrailingComma(out);
        out.push(stack.pop()!, ',');
        needComma = false;
      }
      if (needComma) out.push(',');
      out.push(`${str}"`);
      needComma = !isKey;
      continue;
    }

    if (ch === ':') {
      out.push(ch);
      needComma = false;
      i++;
      continue;
    }

    if (ch === ',') {
      const j = nextNonWs(s, i + 1);
      if (j < n && s[j] !== '}' && s[j] !== ']') out.push(',');
      needComma = false;
      i++;
      continue;
    }

    if (ch === '{' || ch === '[') {
      if (needComma) out.push(',');
      stack.push(ch === '{' ? '}' : ']');
      out.push(ch);
      needComma = false;
      i++;
      continue;
    }

    if (ch === '}' || ch === ']') {
      i++;
      if (stack.at(-1) !== ch) {
        if (mismatch === 'drop' || !stack.includes(ch)) continue;
        while (stack.at(-1) !== ch) out.push(stack.pop()!);
      }
      dropTrailingComma(out);
      out.push(stack.pop()!);
      needComma = true;
      continue;
    }

    const lit = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(s.slice(i, i + 40));
    if (lit) {
      if (needComma) out.push(',');
      out.push(lit[0]);
      i += lit[0].length;
      needComma = true;
      continue;
    }

    i++; // stray character outside any string
  }

  while (stack.length) out.push(stack.pop()!);
  return out.join('');
}

/**
 * Parses the JSON object in a model reply, repairing it only when strict
 * parsing fails. Throws with the start of the raw reply so the defect is
 * visible in logs and in the QStash DLQ reason.
 */
export function parseModelJson(raw: string): unknown {
  const json = extractJson(raw);
  let firstError: unknown;
  try {
    return JSON.parse(json);
  } catch (err) {
    firstError = err;
  }
  try {
    return JSON.parse(escapeControlCharsInStrings(json));
  } catch {
    // fall through to structural repair
  }
  for (const mode of ['unwind', 'drop'] as const) {
    try {
      const parsed = JSON.parse(repairModelJson(json, mode));
      console.warn(`[runpod] repaired malformed model JSON (${String(firstError)})`);
      return parsed;
    } catch {
      // try the next strategy
    }
  }
  const msg = firstError instanceof Error ? firstError.message : String(firstError);
  console.error('[runpod] unparseable model JSON:', raw.slice(0, 4000));
  throw new Error(`${msg} — model output starts: ${raw.slice(0, 1500)}`);
}

const DEFAULT_MAX_TOKENS = 1200;
const DEFAULT_TEMPERATURE = 0.1;

// RunPod samples near-greedily (0.1), so a QStash retry of the same prompt
// returns the same malformed or gate-failing output — on 2026-12-04 all four
// Pulse politics attempts died on identical broken JSON. Each retry samples
// hotter. `attempt` is QStash's Upstash-Retried header (0 on first delivery).
export function retryTemperature(attempt: number): number {
  const a = Number.isFinite(attempt) && attempt > 0 ? attempt : 0;
  return Math.min(0.1 + 0.25 * a, 0.7);
}

export interface RunpodOptions {
  // Overview blocks fit comfortably in the default; Pulse's multi-section
  // analysis needs more room or the JSON gets cut off mid-object.
  maxTokens?: number;
  // Sampling temperature (default 0.1). Callers raise it on retries so a
  // QStash retry doesn't replay the same near-greedy, equally broken output.
  temperature?: number;
}

async function submitJob(
  messages: { role: string; content: string }[],
  { maxTokens = DEFAULT_MAX_TOKENS, temperature = DEFAULT_TEMPERATURE }: RunpodOptions = {},
): Promise<string> {
  const attempts = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const submitRes = await fetch(RUNPOD_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RUNPOD_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          input: {
            openai_route: '/v1/chat/completions',
            openai_input: {
              model: RUNPOD_MODEL,
              messages,
              temperature,
              max_tokens: maxTokens,
            },
          },
          // Job-level policy (not endpoint-level): bounds a single worker's
          // execution time so it can't idle-run past this job, and lets a
          // queued-but-never-picked-up job expire instead of holding a slot.
          // Neither field changes `min workers` — that stays 0 from Step 1 —
          // this is purely about not letting one job overstay once it starts.
          // See JOB_TTL_MS/JOB_EXECUTION_TIMEOUT_MS above for why these must
          // stay aligned with the poll budget rather than a fixed guess.
          policy: {
            executionTimeoutMs: JOB_EXECUTION_TIMEOUT_MS,
            ttl: JOB_TTL_MS,
          },
        }),
      });

      if (!submitRes.ok) {
        throw new Error(`RunPod submission failed: ${submitRes.status} ${submitRes.statusText}`);
      }

      const submit = await submitRes.json();
      return submit.id;
    } catch (err) {
      lastError = err;
      console.error(`[runpod] submission attempt ${attempt}/${attempts} failed:`, err);
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

// This function is the ONLY thing in the codebase that ever calls the RunPod
// endpoint. There are no health checks, keep-alive pings, or warm-up crons
// anywhere else — combined with `min workers = 0` (Step 1) and the async
// `/run` route (queue-based, not `/runsync`), the endpoint has zero standing
// traffic and scales all the way down to zero workers between invocations.
// It only ever spins up when a real cluster is being processed, and the
// `policy.executionTimeoutMs` below caps how long a worker can stay busy per
// job so it can't be left running (and billing) longer than one summary
// actually requires.
//
// Returns the extracted assistant message content as a plain string —
// callers don't need to know about RunPod's/vLLM's response shape.
export async function generateWithRunpod(
  messages: { role: string; content: string }[],
  options: RunpodOptions = {},
): Promise<string> {
  const jobId = await submitJob(messages, options);

  const deadline = Date.now() + POLL_MAX_WAIT_MS;
  let interval = POLL_INTERVAL_START_MS;
  let consecutiveFailures = 0;
  let pollNum = 0;
  // Last status RunPod reported. IN_QUEUE until the deadline means no worker
  // ever took the job (RunPod-side capacity outage, as on 2026-12-01).
  let lastStatus = 'none';

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, interval));
    interval = Math.min(POLL_INTERVAL_MAX_MS, Math.round(interval * POLL_INTERVAL_BACKOFF));
    pollNum++;

    const statusRes = await fetch(STATUS_URL(jobId), {
      headers: { Authorization: `Bearer ${process.env.RUNPOD_API_KEY}` },
    }).catch((err) => {
      console.error(`[runpod] status poll ${pollNum} for job ${jobId} network error:`, err);
      return null;
    });

    // RunPod deletes a job once its ttl expires; a 404 for a job last seen
    // queued means it was never picked up, so stop polling now instead of
    // burning the rest of the budget on a job that no longer exists.
    if (statusRes?.status === 404 && lastStatus === 'IN_QUEUE') {
      throw new Error(
        `RunPod job ${jobId} expired in queue (never picked up by a worker; ttl ${JOB_TTL_MS}ms)`,
      );
    }

    if (!statusRes || !statusRes.ok) {
      const detail = statusRes ? `${statusRes.status} ${statusRes.statusText}` : 'network error';
      consecutiveFailures++;
      console.error(`[runpod] status poll ${pollNum} for job ${jobId} failed (${consecutiveFailures}/${MAX_CONSECUTIVE_POLL_FAILURES}): ${detail}`);
      if (consecutiveFailures >= MAX_CONSECUTIVE_POLL_FAILURES) {
        throw new Error(`RunPod status polling for job ${jobId} failed ${consecutiveFailures} times in a row (last: ${detail})`);
      }
      continue;
    }
    consecutiveFailures = 0;

    const status = await statusRes.json();
    if (typeof status.status === 'string') lastStatus = status.status;

    if (status.status === 'COMPLETED') {
      // RunPod's openai_route responses are usually a single ChatCompletion
      // object, but some worker-vllm versions wrap it in a one-element array
      // — handle both rather than assuming.
      const out = Array.isArray(status.output) ? status.output[0] : status.output;
      const content = out?.choices?.[0]?.message?.content ?? out?.output;
      if (!content) {
        // Shape/content unknown at this point (empty string, worker-level
        // error dict, finish_reason='length' with nothing generated, etc.) —
        // dump the raw output into the error itself so the next occurrence
        // is diagnosable from Vercel logs alone, without needing RunPod
        // dashboard access.
        const raw = JSON.stringify(status.output ?? null).slice(0, 500);
        throw new Error(`RunPod job ${jobId} completed with no usable output content: ${raw}`);
      }
      return content;
    }
    if (status.status === 'FAILED') {
      throw new Error(`RunPod job ${jobId} failed: ${JSON.stringify(status.error)}`);
    }
  }
  throw new Error(`RunPod job ${jobId} timed out after ${POLL_MAX_WAIT_MS}ms (last status ${lastStatus})`);
}

