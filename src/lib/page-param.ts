export type PageSearchParams = Promise<{ page?: string | string[] }>;

/** Page number from ?page (1 when absent), or null when it isn't a valid page. */
export function parsePage(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return 1;
  if (!/^\d+$/.test(value)) return null;
  const n = Number.parseInt(value, 10);
  return n >= 1 ? n : null;
}
