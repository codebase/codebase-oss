/**
 * Backend skill loader. Mirrors `web/lib/skills/loader.ts` but in plain
 * Node ESM so it can be imported by the agent system-prompt builder.
 *
 * Reads `web/skills/<name>/SKILL.md`, parses YAML frontmatter, exposes
 * a matcher that selects skills relevant to a user prompt for implicit
 * auto-load in the dynamic half of the system prompt.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;

/**
 * Ceiling on skills the user may attach to one message. Skill bodies are
 * whole documents appended verbatim to the system prompt, so the cap is a
 * context budget, not a UI preference — the picker, the WS handler, and the
 * prompt builder all clamp to it independently.
 */
export const MAX_EXPLICIT_SKILLS = 3;

/**
 * Resolve user-picked skill names against the catalog. Unknown names are
 * dropped (a stale picker selection must not fail the turn), duplicates
 * collapse, and the result is clamped to MAX_EXPLICIT_SKILLS.
 *
 * @param {string[]} names - Skill names as sent by the client.
 * @returns {object[]} Matching skill records, in the order the user picked them.
 */
export function resolveExplicitSkills(names) {
  if (!Array.isArray(names) || names.length === 0) return [];
  const catalog = loadSkills();
  const seen = new Set();
  const picked = [];
  for (const name of names) {
    if (typeof name !== 'string' || seen.has(name)) continue;
    const skill = catalog.find((s) => s.name === name);
    if (!skill) continue;
    seen.add(name);
    picked.push(skill);
    if (picked.length >= MAX_EXPLICIT_SKILLS) break;
  }
  return picked;
}

/**
 * Resolve `web/skills` regardless of which cwd the backend was launched from.
 * The agent module sits at `web/backend/agent/skills/loader.js`, so
 * `../../../skills` from this file always lands at the canonical directory.
 */
function skillsDir() {
  return resolve(__dirname, '..', '..', '..', 'skills');
}

function parseSkillFile(filePath, slug) {
  try {
    const raw = readFileSync(filePath, 'utf8');
    const match = FRONTMATTER_RE.exec(raw);
    if (!match) return null;
    const fm = parseYaml(match[1]) || {};
    const body = match[2].trim();

    const name = typeof fm.name === 'string' ? fm.name : slug;
    const description = typeof fm.description === 'string' ? fm.description : '';
    const surface = fm.surface === 'starter' ? 'starter' : 'implicit';
    const scaffolds = Array.isArray(fm.scaffolds)
      ? fm.scaffolds.filter((s) => typeof s === 'string')
      : [];
    const requiredEnvVars = Array.isArray(fm.required_env_vars)
      ? fm.required_env_vars.filter((s) => typeof s === 'string')
      : [];
    const starterPrompts = Array.isArray(fm.starter_prompts)
      ? fm.starter_prompts.filter((s) => typeof s === 'string')
      : [];

    if (!description) return null;
    return { name, description, surface, scaffolds, body, requiredEnvVars, starterPrompts };
  } catch (err) {
    console.warn(`[skills] parse failed for ${slug}: ${err.message}`);
    return null;
  }
}

let cache = null;

export function loadSkills(opts = {}) {
  if (cache && !opts.force) return cache;
  const dir = skillsDir();
  if (!existsSync(dir)) {
    cache = [];
    return cache;
  }
  const entries = readdirSync(dir);
  const skills = [];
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

/**
 * Score-based matcher used by buildSystemPrompt to auto-load implicit
 * skills for the current user prompt. Returns matches sorted by score
 * descending.
 *
 * @param {string} userPrompt - User's first turn message.
 * @param {object} [opts]
 * @param {'starter'|'implicit'|'any'} [opts.surface='any'] - Filter by surface. `any` matches both starter and implicit so vendor-integration starters (auth-kit, payments-stripe) also auto-load when the prompt names them.
 * @param {string} [opts.scaffold] - Filter to skills tagged for this scaffold.
 * @param {number} [opts.minMatches=2] - Distinct-keyword hits required.
 * @param {number} [opts.max=2] - Cap on the number of skills returned.
 * @param {string[]} [opts.availableEnvVars=[]] - Env var NAMES configured for the project. Skills declaring `required_env_vars` get a score boost if all are present, and a penalty if any are missing. Without this hint we treat env-var fit as neutral.
 */
export function matchSkillsForPrompt(userPrompt, opts = {}) {
  if (!userPrompt || typeof userPrompt !== 'string') return [];
  const minMatches = opts.minMatches ?? 2;
  const max = opts.max ?? 2;
  const surface = opts.surface ?? 'any';
  const scaffold = opts.scaffold;
  const availableEnvVars = new Set(opts.availableEnvVars ?? []);
  const prompt = userPrompt.toLowerCase();

  let pool = loadSkills();
  if (surface !== 'any') pool = pool.filter((s) => s.surface === surface);
  if (scaffold) {
    pool = pool.filter((s) => s.scaffolds.length === 0 || s.scaffolds.includes(scaffold));
  }

  const scored = [];
  for (const skill of pool) {
    const keywords = new Set(
      skill.description
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 3),
    );
    let hits = 0;
    for (const kw of keywords) {
      if (prompt.includes(kw)) hits++;
    }
    if (hits < minMatches) continue;

    // Env-var fit: if a skill declares required_env_vars, prefer matches
    // where the project actually has those keys configured. We don't
    // hard-filter — a user asking about Stripe before setting the key is
    // still a useful auto-load (the skill body teaches them what to set).
    let bonus = 0;
    if (skill.requiredEnvVars && skill.requiredEnvVars.length > 0) {
      const present = skill.requiredEnvVars.filter((k) => availableEnvVars.has(k)).length;
      const missing = skill.requiredEnvVars.length - present;
      // +1 per present env var, -0.5 per missing — net positive when most
      // are configured, neutral on empty, negative only when explicitly
      // wanted-but-not-set. Doesn't override a strong keyword match.
      bonus = present - missing * 0.5;
    }
    scored.push({ skill, score: hits + bonus });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, max).map((s) => s.skill);
}

/**
 * Render selected skills into a single system-prompt section string.
 * Returns null if no skills matched, so callers can drop the section
 * entirely rather than appending an empty heading.
 *
 * @param {Array} skills - skills selected by matchSkillsForPrompt
 * @param {object} [opts]
 * @param {string[]} [opts.availableEnvVars=[]] - Env var NAMES the project has set. Used to add a "you need to set these" hint per skill when required_env_vars are missing.
 */
export function renderSkillsSection(skills, opts = {}) {
  if (!skills || skills.length === 0) return null;
  const availableEnvVars = new Set(opts.availableEnvVars ?? []);

  const blocks = skills.map((s) => {
    const parts = [`### Skill: ${s.name}`, '', `_${s.description}_`, ''];
    if (s.requiredEnvVars && s.requiredEnvVars.length > 0) {
      const missing = s.requiredEnvVars.filter((k) => !availableEnvVars.has(k));
      if (missing.length > 0) {
        parts.push(
          `**Required env vars NOT yet set: ${missing.map((k) => `\`${k}\``).join(', ')}.** When you finish writing code that uses these, tell the user in chat which keys are missing and where to obtain them, and instruct them to add them in the workspace **Secrets** tab (🔑) — do not invent placeholder values, do not commit a fake key into the code, do not pretend it will work without them.`,
          '',
        );
      } else {
        parts.push(
          `All required env vars (\`${s.requiredEnvVars.join('`, `')}\`) are already set in the project. Reference them as \`process.env.X\`.`,
          '',
        );
      }
    }
    parts.push(s.body);
    return parts.join('\n');
  });

  return [
    `## Active Skills`,
    ``,
    `The following skill instructions apply to this turn — either the user attached them to their message or they were matched from the request. They are intended to guide the design, structure, or behavior of what you build.`,
    ``,
    blocks.join('\n\n---\n\n'),
  ].join('\n');
}
