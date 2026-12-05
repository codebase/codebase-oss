import { loadSkills, type SkillSurface } from '@/lib/skills/loader';

// Must be dynamic: the handler reads query params (surface/scaffold/includeBody).
// Under force-static Next strips searchParams, so every filter silently no-ops
// and callers get the unfiltered catalog back.
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const surface = searchParams.get('surface');
  const scaffold = searchParams.get('scaffold');
  const includeBody = searchParams.get('includeBody') === '1';

  let skills = loadSkills();
  if (surface === 'starter' || surface === 'implicit') {
    skills = skills.filter(s => s.surface === (surface as SkillSurface));
  }
  if (scaffold) {
    skills = skills.filter(s => s.scaffolds.includes(scaffold) || s.scaffolds.length === 0);
  }

  const payload = skills.map(s => ({
    slug: s.slug,
    name: s.name,
    description: s.description,
    surface: s.surface,
    scaffolds: s.scaffolds,
    starterPrompts: s.starterPrompts,
    verifiedDeps: s.verifiedDeps,
    source: s.source,
    ...(includeBody ? { body: s.body } : {}),
  }));

  return Response.json({ skills: payload, count: payload.length });
}
