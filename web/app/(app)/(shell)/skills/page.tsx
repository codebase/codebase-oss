import { loadSkills } from '@/lib/skills/loader';
import { SkillsCatalog } from './SkillsCatalog';

export const dynamic = 'force-static';
export const revalidate = 60;

export default function SkillsPage() {
  const skills = loadSkills().map(s => ({
    slug: s.slug,
    name: s.name,
    description: s.description,
    surface: s.surface,
    scaffolds: s.scaffolds,
    verifiedDeps: s.verifiedDeps,
    source: s.source,
  }));

  return <SkillsCatalog skills={skills} />;
}
