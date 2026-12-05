import { SUGGESTION_POOL } from '@/app/(app)/workspace/suggestionPool';
import { loadSkills } from '@/lib/skills/loader';

export const dynamic = 'force-dynamic';

function parseCount(value: string | null) {
  const count = Number(value ?? 4);
  if (!Number.isFinite(count)) return 4;
  return Math.min(Math.max(Math.trunc(count), 1), 12);
}

/**
 * Take one prompt per skill before taking a second from any, so the row spans
 * app types. Flattening first and slicing let the alphabetically-first skill
 * own every chip — four ways to add auth and nothing else.
 */
function interleave(groups: string[][], count: number) {
  const out: string[] = [];
  const deepest = groups.reduce((max, group) => Math.max(max, group.length), 0);
  for (let i = 0; i < deepest && out.length < count; i++) {
    for (const group of groups) {
      if (out.length >= count) break;
      if (i < group.length) out.push(group[i]!);
    }
  }
  return out;
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const count = parseCount(searchParams.get('count'));
  const scaffold = searchParams.get('scaffold');

  // Keep each skill's prompts in their own group so they can be interleaved
  // rather than flattened — flattening loses the attribution the balance needs.
  const skillGroups = loadSkills()
    .filter((skill) => skill.surface === 'starter')
    .filter((skill) => !scaffold || skill.scaffolds.includes(scaffold) || skill.scaffolds.length === 0)
    .map((skill) => skill.starterPrompts ?? [])
    .filter((prompts) => prompts.length > 0);

  const fallbackPrompts = SUGGESTION_POOL.map((s) => (typeof s === 'string' ? s : s.prompt));
  const prompts = skillGroups.length > 0
    // Shuffle which skill leads so a repeat visit is not the identical row.
    ? interleave(shuffle(skillGroups), count)
    : shuffle(fallbackPrompts).slice(0, count);

  return Response.json({ prompts, count: prompts.length });
}
