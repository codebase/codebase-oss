import { notFound } from 'next/navigation';
import { getSkillBySlug, loadSkills } from '@/lib/skills/loader';
import { SkillDetail } from './SkillDetail';

export const dynamic = 'force-static';
export const revalidate = 60;

export function generateStaticParams() {
  return loadSkills().map(s => ({ slug: s.slug }));
}

export default async function SkillDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const skill = getSkillBySlug(slug);
  if (!skill) notFound();

  // Fields are copied out one by one on purpose: `skill.path` is an absolute
  // server filesystem path and must never cross into the client bundle.
  return (
    <SkillDetail
      skill={{
        slug: skill.slug,
        name: skill.name,
        description: skill.description,
        surface: skill.surface,
        scaffolds: skill.scaffolds,
        verifiedDeps: skill.verifiedDeps,
        source: skill.source,
        starterPrompts: skill.starterPrompts,
        requiredEnvVars: skill.requiredEnvVars,
        body: skill.body,
        raw: skill.raw,
      }}
    />
  );
}
