import Link from 'next/link';
import './AiNotice.css';

const TEXT = {
  article: 'This article was written by AI from published news reports.',
  section: 'Articles in this section are written by AI from published news reports.',
  site: 'Pulse, Overview, Deep-Dive and Macro Landscape articles are written by AI from published news reports.',
} as const;

export const AI_USE_PATH = '/editorial-standards#ai-use';

export default function AiNotice({ scope }: { scope: keyof typeof TEXT }) {
  return (
    <p className="ai-notice">
      {TEXT[scope]} <Link href={AI_USE_PATH}>How we use AI</Link>
    </p>
  );
}
