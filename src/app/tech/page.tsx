// src/app/tech/page.tsx — section hub (briefing archive + topic hubs).

import type { Metadata } from 'next';
import {
  renderSectionHub,
  sectionHubMetadata,
  type SectionHubConfig,
  type SectionSearchParams,
} from '@/components/sectionHub/sectionHubRoute';

const CONFIG: SectionHubConfig = {
  vertical: 'tech',
  label: 'Tech',
  heading: 'Tech Briefings',
  intro:
    'Daily technology intelligence briefings on AI, semiconductors, cloud, cybersecurity and platform regulation — and their market consequences.',
  title: 'Tech of the Day — Daily Intelligence Briefings',
  description:
    'Daily technology intelligence briefings synthesizing top developments across AI, semiconductors, cloud, cybersecurity, and platform shifts.',
  ogTitle: 'MacroStance Tech — Daily Briefings on Technology and Innovation',
  ogDescription:
    'Concise daily synthesis of the most consequential tech events shaping AI, semis, cloud, and software. Updated every 24 hours.',
};

type Props = { searchParams: SectionSearchParams };

export function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return sectionHubMetadata(CONFIG, searchParams);
}

export default function TechPage({ searchParams }: Props) {
  return renderSectionHub(CONFIG, searchParams);
}
