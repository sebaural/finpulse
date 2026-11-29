// src/app/geopolitics/page.tsx — section hub (briefing archive + topic hubs).

import type { Metadata } from 'next';
import {
  renderSectionHub,
  sectionHubMetadata,
  type SectionHubConfig,
  type SectionSearchParams,
} from '@/components/sectionHub/sectionHubRoute';

const CONFIG: SectionHubConfig = {
  vertical: 'geopolitics',
  label: 'Geopolitics',
  heading: 'Geopolitics Briefings',
  intro:
    'Daily geopolitical intelligence briefings on conflict, diplomacy, sanctions, energy and trade policy — and what each development means for global markets.',
  title: 'Geopolitics of the Day — Daily Intelligence Briefings',
  description:
    'Daily geopolitical intelligence briefings synthesizing the top global developments — from conflict and diplomacy to energy markets and trade policy.',
  ogTitle: 'MacroStance Geopolitics — Daily Briefings on Global Risk and Markets',
  ogDescription:
    'Concise daily synthesis of the most consequential geopolitical events shaping global markets, energy, and policy. Updated every 24 hours.',
};

type Props = { searchParams: SectionSearchParams };

export function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return sectionHubMetadata(CONFIG, searchParams);
}

export default function GeopoliticsPage({ searchParams }: Props) {
  return renderSectionHub(CONFIG, searchParams);
}
