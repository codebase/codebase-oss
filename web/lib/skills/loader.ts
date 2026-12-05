/**
 * Server-side skill loader. Reads `web/skills/<name>/SKILL.md`, parses YAML
 * frontmatter, returns typed Skill records. One source of truth for the
 * /skills page, the /api/skills route, the workspace starter chips, and the
 * backend implicit-skill matcher in `buildSystemPrompt`.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

export type SkillSurface = 'starter' | 'implicit';

export type Skill = {
  /** Directory name under `web/skills/`. The URL segment for the detail page.
   *  Distinct from `name`, which is free-form frontmatter and may be absent. */
  slug: string;
  name: string;
  description: string;
  surface: SkillSurface;
  scaffolds: string[];
  verifiedDeps?: string[];
  source?: string;
  starterPrompts?: string[];
  requiredEnvVars?: string[];
  /** Markdown after the frontmatter — what the agent is actually given. */
  body: string;
  /** The verbatim SKILL.md, frontmatter included. What the raw view copies. */
  raw: string;
  path: string;
};

type RawFrontmatter = {
  name?: unknown;
  description?: unknown;
  surface?: unknown;
  scaffolds?: unknown;
  verified_deps?: unknown;
  source?: unknown;
  starter_prompts?: unknown;
  required_env_vars?: unknown;
};

const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;

function skillsDir(): string {
  // Next.js runs from `web/` as cwd. From the backend (which runs from
  // repo root) we need to descend into `web/skills`. Probe both.
  const here = join(process.cwd(), 'skills');
  if (existsSync(here)) return here;
  return join(process.cwd(), 'web', 'skills');
}

function parseSkillFile(filePath: string, slug: string): Skill | null {
  const raw = readFileSync(filePath, 'utf8');
  const match = FRONTMATTER_RE.exec(raw);
  if (!match) {
    console.warn(`[skills] ${slug}: no frontmatter — skipping`);
    return null;
  }
  const fm = parseYaml(match[1] ?? '') as RawFrontmatter;
  const body = (match[2] ?? '').trim();

  const name = typeof fm.name === 'string' ? fm.name : slug;
  const description = typeof fm.description === 'string' ? fm.description : '';
  const surface: SkillSurface = fm.surface === 'starter' ? 'starter' : 'implicit';
  const scaffolds = Array.isArray(fm.scaffolds) ? fm.scaffolds.filter(s => typeof s === 'string') as string[] : [];
  const verifiedDeps = Array.isArray(fm.verified_deps) ? fm.verified_deps.filter(s => typeof s === 'string') as string[] : undefined;
  const source = typeof fm.source === 'string' ? fm.source : undefined;
  const starterPrompts = Array.isArray(fm.starter_prompts) ? fm.starter_prompts.filter(s => typeof s === 'string') as string[] : undefined;
  const requiredEnvVars = Array.isArray(fm.required_env_vars) ? fm.required_env_vars.filter(s => typeof s === 'string') as string[] : undefined;

  if (!description) {
    console.warn(`[skills] ${slug}: missing description — skipping`);
    return null;
  }

  return { slug, name, description, surface, scaffolds, verifiedDeps, source, starterPrompts, requiredEnvVars, body, raw, path: filePath };
}

let cache: Skill[] | null = null;

export function loadSkills(opts: { force?: boolean } = {}): Skill[] {
  if (cache && !opts.force) return cache;
  const dir = skillsDir();
  if (!existsSync(dir)) {
    cache = [];
    return cache;
  }
  const entries = readdirSync(dir);
  const skills: Skill[] = [];
  for (const slug of entries) {
    const skillPath = join(dir, slug, 'SKILL.md');
    if (!existsSync(skillPath)) continue;
    if (!statSync(join(dir, slug)).isDirectory()) continue;
    const skill = parseSkillFile(skillPath, slug);
    if (skill) skills.push(skill);
  }
  skills.sort((a, b) => a.name.localeCompare(b.name));
  cache = skills;
  return cache;
}

export function getSkillsBySurface(surface: SkillSurface): Skill[] {
  return loadSkills().filter(s => s.surface === surface);
}

export function getSkillsForScaffold(scaffold: string): Skill[] {
  return loadSkills().filter(s => s.scaffolds.includes(scaffold) || s.scaffolds.length === 0);
}

export function getSkillByName(name: string): Skill | undefined {
  return loadSkills().find(s => s.name === name);
}

export function getSkillBySlug(slug: string): Skill | undefined {
  return loadSkills().find(s => s.slug === slug);
}

/**
 * Compute matching skills for a given user prompt. Used by the backend
 * implicit-skill matcher to auto-inject relevant skill bodies into the
 * system prompt without the user explicitly picking them.
 *
 * Match strategy: split the description into keywords (>3 chars, lowercased),
 * count overlap with the prompt. Threshold of 2 distinct hits required to
 * avoid noisy single-word matches.
 */
export function matchSkillsForPrompt(userPrompt: string, opts: { surface?: SkillSurface | 'any'; scaffold?: string; minMatches?: number } = {}): Skill[] {
  const minMatches = opts.minMatches ?? 2;
  const prompt = userPrompt.toLowerCase();
  let pool = loadSkills();
  if (opts.surface && opts.surface !== 'any') pool = pool.filter(s => s.surface === opts.surface);
  if (opts.scaffold) pool = pool.filter(s => s.scaffolds.includes(opts.scaffold!) || s.scaffolds.length === 0);

  const scored: { skill: Skill; score: number }[] = [];
  for (const skill of pool) {
    const keywords = new Set(
      skill.description
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(w => w.length > 3),
    );
    let hits = 0;
    for (const kw of keywords) {
      if (prompt.includes(kw)) hits++;
    }
    if (hits >= minMatches) scored.push({ skill, score: hits });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map(s => s.skill);
}
