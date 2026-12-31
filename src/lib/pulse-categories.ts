import type { PulseCategoryConfig, PulseSlug } from '@/types/pulse';

// Keyword lists and NewsAPI queries that sort feed stories into these
// categories live in pulse-ingest.ts.
export const PULSE_CATEGORIES: Record<PulseSlug, PulseCategoryConfig> = {
  economy: {
    pulseSlug: 'economy',
    label: 'Economy',
    intro:
      'Central banks, inflation, jobs, trade and company earnings. Each article takes one economic story, sets out three competing views of it, and compares the two broad narratives behind them.',
    description:
      'Daily articles on central banks, inflation, jobs, trade and earnings, each setting out three competing views of one economic story.',
  },
  technology: {
    pulseSlug: 'technology',
    label: 'Technology',
    intro:
      'AI, chips, cybersecurity and the companies and regulators shaping them. Each article explains one technology story through the people who gain, lose or set the rules.',
    description:
      'Daily articles on AI, chips, cybersecurity and tech regulation, each explaining one story through the groups it affects.',
  },
  politics: {
    pulseSlug: 'politics',
    label: 'Politics',
    intro:
      'Elections, governments, legislation and diplomacy around the world. Each article follows one political story and gives the case made by three of the sides involved.',
    description:
      'Daily articles on elections, governments, legislation and diplomacy, each giving the case made by three sides of one political story.',
  },
  information: {
    pulseSlug: 'information',
    label: 'Information',
    intro:
      'Media, propaganda, disinformation and press freedom. Each article looks at how one story is being told, who is telling it, and which accounts conflict.',
    description:
      'Daily articles on media, propaganda, disinformation and press freedom, each showing how one story is told and where accounts conflict.',
  },
};

export const PULSE_SLUGS = Object.keys(PULSE_CATEGORIES) as PulseSlug[];

export function isPulseSlug(value: string): value is PulseSlug {
  return value in PULSE_CATEGORIES;
}

export function resolvePulseSlug(value: string): PulseSlug | null {
  if (!value) return null;

  const decoded = decodeURIComponent(value).trim();
  if (isPulseSlug(decoded)) return decoded;

  const segments = decoded.split('/').filter(Boolean);
  const last = segments.at(-1);
  if (last && isPulseSlug(last)) return last;

  return null;
}
