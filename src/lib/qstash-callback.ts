// Shared URL builders for the QStash fan-out (overview, pulse, topics).

// VERCEL_URL (injected by Vercel, no protocol) targets this exact deployment;
// SITE_URL is the local-dev fallback.
export function selfBaseUrl(): string | undefined {
  return process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : process.env.SITE_URL;
}

// QStash calls this once a message has used up its retries. The SDK has no
// option for failure-callback headers, so the Deployment Protection bypass
// goes in the query string, which Vercel accepts as well as the header.
export function failureCallbackUrl(): string {
  const url = new URL('/api/alerts/qstash-failure', selfBaseUrl() ?? 'http://localhost:3000');
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) url.searchParams.set('x-vercel-protection-bypass', bypass);
  return url.toString();
}
