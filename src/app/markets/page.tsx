// src/app/markets/page.tsx — section hub (briefing archive + topic hubs).

import type { Metadata } from 'next';
import {
  renderSectionHub,
  sectionHubMetadata,
  type SectionHubConfig,
  type SectionSearchParams,
} from '@/components/sectionHub/sectionHubRoute';

const CONFIG: SectionHubConfig = {
  vertical: 'markets',
  label: 'Markets',
  heading: 'Markets Briefings',
  intro:
    'Daily market intelligence briefings across equities, fixed income, FX, commodities and central-bank policy.',
  title: 'Markets of the Day — Daily Intelligence Briefings',
  description:
    'Daily markets intelligence briefings synthesizing top developments across equities, fixed income, FX, commodities, and central-bank policy.',
  ogTitle: 'MacroStance Markets — Daily Briefings on Global Capital Markets',
  ogDescription:
    'Concise daily synthesis of the most consequential market events shaping equities, rates, FX, and commodities. Updated every 24 hours.',
};

type Props = { searchParams: SectionSearchParams };

export function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return sectionHubMetadata(CONFIG, searchParams);
}

export default function MarketsPage({ searchParams }: Props) {
  return renderSectionHub(CONFIG, searchParams);
}
