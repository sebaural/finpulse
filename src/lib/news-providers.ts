// src/lib/news-providers.ts
//
// NewsAPI and Finnhub fetchers shared by the briefing pipelines and Pulse.

export interface ProviderArticle {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  description?: string;
}

interface NewsApiResponse {
  articles: {
    title: string | null;
    url: string | null;
    source: { name: string | null };
    publishedAt: string | null;
    description: string | null;
  }[];
}

interface FinnhubNewsArticle {
  datetime: number; // Unix timestamp (seconds)
  headline: string;
  source: string;
  summary: string;
  url: string;
}

// Finnhub sometimes hangs at 15:00 UTC, exactly when the briefings cron starts,
// and only answers with a 504 after 60s (2026-12-15, 12-23 and 12-25). It
// normally responds in under a second.
const ATTEMPT_TIMEOUT_MS = 8_000;
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 2_000;

/** One line, no HTML error pages: this text ends up in the logs and alert email. */
async function describeHttpError(provider: string, res: Response): Promise<string> {
  const body = await res.text().catch(() => '');
  let message = '';
  try {
    const parsed = JSON.parse(body) as { message?: string; error?: string }; // NewsAPI / Finnhub
    message = parsed.message ?? parsed.error ?? '';
  } catch {
    // HTML or plain text; the status code says enough
  }
  return `${provider} error ${res.status}${message ? `: ${message.slice(0, 120)}` : ''}`;
}

/**
 * GET + JSON with a per-attempt timeout. Retries timeouts, network errors and
 * 5xx; never 4xx, since retrying a 429 only burns more quota. Error messages
 * never include the URL, which carries the API key.
 */
async function fetchProviderJson<T>(provider: string, url: string): Promise<T> {
  let lastError = '';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    let res: Response;
    try {
      res = await fetch(url, {
        next: { revalidate: 0 },
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
      if (res.ok) return (await res.json()) as T;
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'TimeoutError';
      lastError = timedOut
        ? `${provider} timed out after ${ATTEMPT_TIMEOUT_MS / 1000}s`
        : `${provider} request failed`;
      continue;
    }
    lastError = await describeHttpError(provider, res);
    if (res.status < 500) break;
  }
  throw new Error(lastError);
}

export async function fetchFromNewsApi(apiKey: string, rawQuery: string): Promise<ProviderArticle[]> {
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const data = await fetchProviderJson<NewsApiResponse>(
    'NewsAPI',
    `https://newsapi.org/v2/everything` +
      `?q=${encodeURIComponent(rawQuery)}` +
      `&language=en` +
      `&sortBy=publishedAt` +
      `&from=${twoDaysAgo}` +
      `&pageSize=20` +
      `&apiKey=${apiKey}`,
  );
  return data.articles.map((a) => ({
    title: a.title ?? 'Untitled',
    url: a.url ?? '',
    source: a.source.name ?? 'Unknown',
    publishedAt: a.publishedAt ?? new Date().toISOString(),
    description: a.description ?? undefined,
  }));
}

export async function fetchFromFinnhub(apiKey: string): Promise<ProviderArticle[]> {
  const data = await fetchProviderJson<FinnhubNewsArticle[]>(
    'Finnhub',
    `https://finnhub.io/api/v1/news?category=general&token=${apiKey}`,
  );
  return data.map((a) => ({
    title: a.headline || 'Untitled',
    url: a.url || '',
    source: a.source || 'Finnhub',
    publishedAt: new Date(a.datetime * 1000).toISOString(),
    description: a.summary || undefined,
  }));
}
