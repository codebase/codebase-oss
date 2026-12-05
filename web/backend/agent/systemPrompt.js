/**
 * System Prompt Builder
 *
 * Assembles the system prompt for the agentic loop from multiple layers:
 *   1. Base instructions (tool usage, safety, coding guidelines)
 *   2. Project instructions (AGENTS.md / CODEX.md from the project)
 *   3. Environment context (cwd, OS, available tools)
 *   4. Turn context (first build vs follow-up scope, design direction)
 *
 * The approved plan and Q&A answers are not sections here: the plan rides in
 * the first build prompt, and Q&A answers are written into CONTEXT.md.
 *
 * IMPROVEMENT over Codex: Codex splits instructions across system prompt,
 * developer messages, and user messages (8 separate injection points).
 * This makes it hard to reason about what the model actually sees.
 * We consolidate into a single, well-structured system prompt that's
 * easy to read, debug, and tune.
 *
 * IMPROVEMENT: Codex's base instructions are model-specific (different
 * templates per model family). We use one universal prompt that works
 * across all Chat Completions providers. Model-specific quirks are
 * handled in the provider layer, not the prompt.
 */

import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'crypto';
import { createLogger } from '../lib/logger.js';
import { buildMemoryContext, buildUserMemoryContext } from './memoryManager.js';
import { getBackendToolDefinitions } from './toolDefinitions.js';
import {
  SYSTEM_PROMPT_DYNAMIC_BOUNDARY,
  SYSTEM_PROMPT_SCAFFOLD_BOUNDARY,
  composeSystemPrompt,
} from './prompts/system.js';
import { buildScaffoldSourcePack } from './scaffoldSourcePack.js';
import { WORKSPACE_MOBILE_VIEWPORT } from './qualityViewports.js';
import { firstBuildScope, followUpScope } from './prompts/scope.js';
import { isDirectBuild } from '../services/buildWorkflowPolicy.js';
import { isBaseScaffold, isGameScaffold } from '../services/scaffoldResolver.js';
import { baseRecipePromptSection } from '../services/baseRecipes.js';
import { getScaffold, orientationOf, projectTypeOf } from '../services/scaffoldRegistry.js';
import { isInHouseModel } from '../providers/registry.js';

export {
  SYSTEM_PROMPT_DYNAMIC_BOUNDARY,
  SYSTEM_PROMPT_SCAFFOLD_BOUNDARY,
} from './prompts/system.js';

const log = createLogger('SystemPrompt');

const THREE_INSTANCED_COLOR_RULE = `- **Three.js instance colors are objects, not hex values.** \`InstancedMesh.setColorAt(index, color)\` requires a \`THREE.Color\`: use \`const color = new THREE.Color().setHex(hex); mesh.setColorAt(index, color)\`, then set \`mesh.instanceColor.needsUpdate = true\`. Passing a number causes \`color.toArray is not a function\` at runtime.`;

const IMAGES_LINE_STATIC = `- **Images:** follow the Images section. On a first build, generate the hero (and at most one more key image) with \`generate_image\` into \`assets/\`; every other image is placeholder markup with \`src="assets/placeholder.svg"\`. Never a src-less \`<img>\`, never stock-photo URLs.`;
const IMAGES_LINE_PUBLIC = `- **Images:** follow the Images section. On a first build, generate the hero (and at most one more key image) with \`generate_image\` into \`public/images/\`; every other image is placeholder markup with \`src="/images/placeholder.svg"\`. Never a src-less \`<img>\`, never stock-photo URLs.`;

const BACKEND_TOOLS_GUIDE = `## Backend Tools (Codebase BaaS)

The platform can provision a SQLite-backed REST API for apps that need persisted data. Use it for todos, posts, comments, profiles, dashboards, saved settings, and anything that should survive a reload. Skip it for static pages, calculators, or purely client-side demos.

### When To Use

- Use \`backend_provision\` first when the build needs persisted data.
- Use \`backend_create_table\` once per persisted concept.
- Use \`backend_seed\` for 1-10 sample rows so first load has useful data.
- Use \`backend_query\` to inspect seed data or debug integration.

### Table Rules

- Do not declare \`id\` or \`created\`; the platform adds them automatically.
- Use column types \`text\`, \`integer\`, \`real\`, or \`blob\`.
- Default demo access is \`read: "public"\`, \`write: "public"\` unless the user clearly asked for private/authenticated data.
- Use \`read: "public"\`, \`write: "auth"\` for public content written by signed-in users.
- Use \`read: "auth"\`, \`write: "auth"\` for private dashboards or authenticated-only data.

### Frontend Integration

Use the public URL returned by the tools. Do not hardcode localhost or call the admin API yourself. The generated frontend should use ordinary fetch calls against \`/api/records/v1/{table}\`.`;

/**
 * F14b — instruction-file integrity tracking. The agent's tool surface
 * already refuses writes to AGENTS.md / CONTEXT.md / RULES.md (F14a in
 * toolHandlers.js::safePath), but a bug in the safePath check, a symlink
 * attack, or a different code path that touches the file would silently
 * poison every subsequent system prompt. We hash the loaded instruction
 * set on first read and refuse to load if the hash diverges later in the
 * session — failing loud rather than executing under attacker-controlled
 * instructions. Legitimate session-restart flows clear the hash via
 * resetInstructionHash().
 */
const _instructionHashes = new Map();

export function resetInstructionHash(projectRoot) {
  if (!projectRoot) return;
  _instructionHashes.delete(path.resolve(projectRoot));
}

/**
 * Instruction file names to search for, in priority order.
 * First match per directory wins.
 */
const INSTRUCTION_FILES = [
  'AGENTS.override.md',
  'AGENTS.md',
  'CODEX.md',
  '.codebase-instructions.md',
];

/**
 * User-authored context files. These are separate from INSTRUCTION_FILES
 * because they are user-written (not agent-generated) and should be injected
 * as dedicated sections in the system prompt.
 *
 * Every scaffold ships its own RULES.md as the rulebook the model must obey,
 * and the largest (vanilla, game) run past 11 KB. A 5 KB cap silently cut
 * the rules of 8 of 13 scaffolds while the source pack pasted 35 KB of code;
 * the digest freed that budget, so the whole rulebook fits. A test keeps
 * every shipped RULES.md/CONTEXT.md/DESIGN.md under these caps.
 *
 * DESIGN.md is optional: the game scaffolds ship one (how the genre should
 * feel — colour roles, sound language, session shape) and it only earns its
 * tokens if the model actually sees it. App scaffolds carry their design as
 * tokens in a stylesheet plus a CONTEXT.md section instead.
 */
export const USER_CONTEXT_FILES = [
  { file: 'CONTEXT.md', header: 'Project Context (User-Defined)', maxBytes: 10_000 },
  { file: 'DESIGN.md', header: 'Design Direction (User-Defined)', maxBytes: 4_000 },
  { file: 'RULES.md', header: 'Project Rules (User-Defined)', maxBytes: 12_000 },
];

/**
 * RULES.md is the rulebook every model gets: the invariants that break the
 * preview, the build or the platform, or that a user would see as a failure.
 * How code is written in the scaffold (file layout, patterns, verification
 * habits, polish checklists) lives in the file the manifest names under
 * `prompt.conventions` (`.codebase/CONVENTIONS.md`) and is injected only for
 * the in-house model tier, which needs the steering; a strong third-party
 * model gets the invariants alone, so the two can be compared.
 */
export const CONVENTIONS_MAX_BYTES = 12_000;

/**
 * Maximum size of project instructions to include (bytes).
 * Prevents a huge AGENTS.md from blowing the context.
 */
const MAX_INSTRUCTIONS_BYTES = 20_000;

/**
 * The base system prompt — the cacheable static prefix. Assembled from the
 * modular section files under ./prompts/ via composeSystemPrompt(). Toggle
 * sections by passing options here; per-session interpolation stays out of
 * the cacheable half.
 */
const BASE_INSTRUCTIONS = composeSystemPrompt();

/**
 * Per-scaffold orientation block. Reasoning models (MiniMax M2.7) stall in
 * thinking mode when they lack concrete grounding — our bare-system-prompt
 * test reproduced the production idle-timeout with 0 tool_calls and 500
 * tokens of thought. Adding role + scaffold specifics up front collapses
 * that to ~50 tokens and an immediate tool call. See scaffold-prompt audit.
 *
 * Kept intentionally short — the detailed rules live in AGENTS.md and
 * CONTEXT.md which land later in the prompt. This block exists to steer
 * the first action, not to teach the conventions.
 *
 * The text lives in each scaffold's `.codebase/ORIENTATION.md` (manifest
 * `prompt.orientation`). The engine's shared rules reach it through tokens
 * filled in here, because they are platform policy, not scaffold knowledge.
 */
function renderOrientation(scaffoldId) {
  const text = orientationOf(scaffoldId);
  if (text === null) return null;
  const imagesLine = projectTypeOf(scaffoldId) === 'static' ? IMAGES_LINE_STATIC : IMAGES_LINE_PUBLIC;
  return text
    .replaceAll('{{IMAGES_LINE}}', imagesLine)
    .replaceAll('{{THREE_INSTANCED_COLOR_RULE}}', THREE_INSTANCED_COLOR_RULE)
    .replaceAll('{{MOBILE_VIEWPORT_WIDTH}}', String(WORKSPACE_MOBILE_VIEWPORT.width))
    .replaceAll('{{MOBILE_VIEWPORT_HEIGHT}}', String(WORKSPACE_MOBILE_VIEWPORT.height));
}

/**
 * Build the complete system prompt for an agentic session.
 *
 * @param {object} options
 * @param {string} options.projectRoot - Absolute path to the project directory
 * @param {string} [options.scaffoldId] - Scaffold this project was cloned from (scaffold-vanilla, -react, -next, …). Enables a scaffold-specific orientation block.
 * @param {boolean} [options.isFollowUp] - This turn changes an existing app. Selects the follow-up scope section and skips the Design Director.
 * @param {string} [options.originalPrompt] - The owner's raw first request. The Design Director reads this, never the enriched build prompt.
 * @param {string} [options.additionalInstructions] - Extra instructions (e.g. from session config)
 * @param {boolean} [options.backendToolsAvailable] - Whether backend tools are present in this agent run
 * @param {string[]} [options.explicitSkills] - Skill names the user picked in the prompt bar. Overrides keyword auto-match and is not gated behind SKILLS_AUTOMATCH_ENABLED — an explicit pick is unambiguous intent.
 * @returns {Promise<string>} The assembled system prompt
 */
export async function buildSystemPrompt(options) {
  return (await buildSystemPromptWithMeta(options)).prompt;
}

/**
 * buildSystemPrompt plus what was decided while assembling it — today whether
 * the scaffold conventions were injected (`modelId` is an in-house model and
 * the scaffold ships a conventions file), which the Governor summary records
 * so builds with and without conventions can be told apart.
 *
 * @returns {Promise<{ prompt: string, meta: { conventionsInjected: boolean, conventionsFile: string | null } }>}
 */
export async function buildSystemPromptWithMeta({
  projectRoot,
  scaffoldId,
  recipe = null,
  projectId,
  userId,
  isFollowUp = false,
  originalPrompt,
  additionalInstructions,
  userPrompt,
  explicitSkills,
  modelId = null,
  backendToolsAvailable = getBackendToolDefinitions().length > 0,
}) {
  // Static prefix (BASE_INSTRUCTIONS) and the cache-boundary sentinel sit
  // at the front of the joined output. Provider adapters split on the
  // sentinel to emit two Anthropic `cache_control: ephemeral` blocks; non-
  // Anthropic providers strip it. Everything pushed below the sentinel is
  // the dynamic suffix — its content can change across builds without
  // invalidating the cached static prefix.
  const sections = [BASE_INSTRUCTIONS, SYSTEM_PROMPT_DYNAMIC_BOUNDARY];

  // Tracks whether any per-scaffold content (orientation, manifest, source
  // pack, protected paths) was actually pushed since the cache boundary.
  // The SCAFFOLD_BOUNDARY sentinel is only emitted if we have something to
  // close — an empty middle block adds a bogus sentinel and confuses the
  // provider adapter.
  let scaffoldContentEmitted = false;

  // --- Scaffold orientation (framing for reasoning models) ---
  // Inserted RIGHT after BASE_INSTRUCTIONS so the model sees concrete project
  // grounding before the AGENTS.md / CONTEXT.md blocks below. Empirically
  // cuts MiniMax-M2.7's thinking budget from ~500 tokens → ~50 tokens and
  // converts zero-tool-call turns into immediate tool_calls.
  // The Base scaffold's block is shared by every recipe; what the app is FOR
  // comes from the recipe (services/baseRecipes.js), appended right after it.
  const orientation = renderOrientation(scaffoldId);
  if (orientation) {
    sections.push(orientation);
    scaffoldContentEmitted = true;
  }
  // The Base recipe (payments/social/game/mint) says what to build on the
  // shared stack. Only a Base scaffold carries one; follow-ups reuse the
  // session's recipe so the intent never drifts between turns.
  const recipeSection = isBaseScaffold(scaffoldId) ? baseRecipePromptSection(recipe) : null;
  if (recipeSection) {
    sections.push(recipeSection);
    scaffoldContentEmitted = true;
  }

  // --- Scaffold manifest summary (build command, framework, output dir) ---
  // The manifest is the single source of truth shared by the validator,
  // the protected-path guard, the smoke test, and this prompt. Surfacing
  // its key facts up-front means the LLM doesn't guess at the framework
  // or build command on every turn.
  let manifest = null;
  try {
    const { loadProjectManifest } = await import('./scaffoldManifest.js');
    manifest = await loadProjectManifest(projectRoot);
    if (manifest) {
      const lines = [
        `## Scaffold Facts`,
        ``,
        `This project was cloned from **${manifest.scaffoldId}** (${manifest.framework}).`,
        ``,
      ];
      if (manifest.buildCommand) {
        lines.push(`- Build: \`${manifest.buildCommand}\` → \`${manifest.buildOutput}\``);
      } else {
        lines.push(`- Build: none (no-build scaffold — modules load natively in the browser)`);
      }
      if (manifest.previewMode) {
        lines.push(`- Preview mode: \`${manifest.previewMode}\``);
      }
      if (manifest.previewCommand) {
        const cwd = manifest.previewCwd || '.';
        const readyPath = manifest.previewReadyPath || '/';
        lines.push(`- Live preview: \`${manifest.previewCommand}\` from \`${cwd}\`; ready path \`${readyPath}\``);
      }
      if (manifest.checkCommand) {
        lines.push(`- Scaffold check: \`${manifest.checkCommand}\` names the broken scaffold invariant in plain English. Run it FIRST whenever a build or preview fails. Run it at most ONCE when you believe the app is complete — **if it passes, you are DONE: end your turn immediately.** A passing check will not change without new edits, so do NOT re-run it or keep narrating — re-running a green check stalls the build and wastes turns.`);
      }
      if (manifest.preinstalledModules) {
        lines.push(`- \`node_modules\` is pre-installed — do NOT run \`npm install\` unless you've added a new dependency to \`package.json\``);
      }
      if (manifest.packageManager) {
        lines.push(`- Package manager: \`${manifest.packageManager}\``);
      }
      if (Array.isArray(manifest.editableFiles) && manifest.editableFiles.length > 0) {
        lines.push(`- Preferred edit surface: ${manifest.editableFiles.map((p) => `\`${p}\``).join(', ')}`);
      }
      if (Array.isArray(manifest.guardedFiles) && manifest.guardedFiles.length > 0) {
        lines.push(`- Guarded glue/config paths: ${manifest.guardedFiles.map((p) => `\`${p}\``).join(', ')}`);
      }
      if (manifest.knownFlaky) {
        lines.push(`- ⚠️ This scaffold is known-flaky for AI builds — be conservative, prefer additive changes over restructuring.`);
      }
      sections.push(lines.join('\n'));
      scaffoldContentEmitted = true;
    }
  } catch {
    // Manifest absent or unreadable — fine, fall through.
  }

  // --- Scaffold source pack (inlined always-touched files) ---
  // Stays in the same cache block as the orientation/manifest/protected
  // paths above (block[1]) — all per-scaffold content the model needs to
  // know is here. Anthropic gets one cache hit covering ALL of it.
  if (scaffoldId) {
    try {
      const sourcePack = await buildScaffoldSourcePack(projectRoot, scaffoldId);
      if (sourcePack) {
        sections.push(sourcePack);
        scaffoldContentEmitted = true;
      }
    } catch (err) {
      log.warn('scaffold source pack failed; continuing without inline source', {
        scaffoldId,
        error: err?.message,
      });
    }
  }

  // --- Protected scaffold files (preventive layer for the shell guard) ---
  // The shell tool refuses destructive ops on these paths at runtime. We
  // also surface the list here so the model never tries the destructive
  // call in the first place. Both layers come from the same source so they
  // can never disagree (see agent/protectedPathGuard.js).
  try {
    const { loadProtectedPaths } = await import('./protectedPathGuard.js');
    const protectedPaths = await loadProtectedPaths({ projectRoot, scaffoldId });
    if (protectedPaths.size > 0) {
      const list = [...protectedPaths]
        .filter((p) => !p.startsWith('.git')) // .git is obvious; keep noise down
        .sort()
        .map((p) => `- \`${p}\``)
        .join('\n');
      sections.push(
        `## Protected Scaffold Files (do not delete)\n\n` +
        `These files are part of the project scaffold and the shell tool will refuse \`rm\`, \`rmdir\`, \`unlink\`, \`git rm\`, \`mv\`, \`> path\`, \`truncate\`, and \`find -delete\` against any of them.\n\n` +
        `**If a build fails, fix the underlying error — do not delete scaffold files to "clean up".** Use \`edit_file\` or \`write_file\` to change a file's contents instead.\n\n` +
        list,
      );
      scaffoldContentEmitted = true;
    }
  } catch (err) {
    // Non-fatal — if the guard module can't load its list, we fall back
    // to the runtime refusal as the only protection layer.
  }

  // --- Scaffold cache boundary ---
  // Closes the per-scaffold cache block. Everything below (AGENTS.md,
  // CONTEXT.md, memory, environment, plan, Q&A, follow-up) is per-project
  // or per-build and lands in block[2], which won't cache-hit as reliably.
  // Skipped when no per-scaffold content was pushed — a bare sentinel
  // with nothing in front of it would create an empty middle block.
  if (scaffoldContentEmitted) {
    sections.push(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY);
  }

  // --- Project instructions (AGENTS.md) ---
  const projectInstructions = await loadProjectInstructions(projectRoot);
  if (projectInstructions) {
    sections.push(`## Project Instructions\n\nThe following instructions come from the project's configuration files. Follow them.\n\n${projectInstructions}`);
  }

  // --- User-authored context files (CONTEXT.md, RULES.md) ---
  for (const { file, header, maxBytes } of USER_CONTEXT_FILES) {
    const content = await loadUserContextFile(projectRoot, file, maxBytes);
    if (content) {
      sections.push(`## ${header}\n\nThe following was written by the project owner. Respect these requirements.\n\n${content}`);
    }
  }

  // --- Scaffold conventions (in-house model tier only; see CONVENTIONS_MAX_BYTES) ---
  const conventionsFile = getScaffold(scaffoldId)?.manifest?.prompt?.conventions || null;
  let conventionsInjected = false;
  if (conventionsFile && isInHouseModel(modelId)) {
    const content = await loadUserContextFile(projectRoot, conventionsFile, CONVENTIONS_MAX_BYTES);
    if (content) {
      sections.push(`## Scaffold Conventions\n\nHow code is written in this scaffold. Follow these unless the rules above or the user say otherwise.\n\n${content}`);
      conventionsInjected = true;
    }
  }

  // --- User memory (preferences that follow the user across projects) ---
  if (userId) {
    try {
      const userMemory = await buildUserMemoryContext(userId);
      if (userMemory) sections.push(userMemory);
    } catch { /* user memory is best-effort */ }
  }

  // --- Project memory (from previous sessions) ---
  const memoryContext = await buildMemoryContext(projectRoot);
  if (memoryContext) {
    sections.push(memoryContext);
  }

  // --- Environment context ---
  sections.push(buildEnvironmentContext(projectRoot, manifest));

  // --- Backend tools section ---
  // Keep this guide conditional so disabled infrastructure does not consume
  // prompt budget or invite the model to call unavailable tools.
  if (backendToolsAvailable) {
    sections.push(BACKEND_TOOLS_GUIDE);
  }

  // --- Turn scope: a first build ships the core experience within a budget;
  // a follow-up changes only what was asked. Game scaffolds carry their own bounded
  // first-build rules in the orientation block.
  if (isFollowUp) {
    // Mirrors selectBuildTurnTools: direct-build follow-ups have no shell.
    sections.push(followUpScope({ shellAvailable: !isDirectBuild({ session: { scaffoldId } }) }));
  } else if (!isGameScaffold(scaffoldId)) {
    sections.push(firstBuildScope());
  }

  // --- Additional instructions ---
  if (additionalInstructions) {
    sections.push(`## Additional Instructions\n\n${additionalInstructions}`);
  }

  // --- Available project secrets (env var names, never values) ---
  // Surface the set of env vars the project owner has configured so the
  // agent can write `process.env.X` references that will resolve at
  // preview runtime. Values never reach this prompt — only names.
  // Failing to fetch (no Convex, no master KEK, network blip) is non-
  // fatal: the agent just doesn't know about the keys and the user
  // can re-prompt with the names if they need to.
  let availableSecretNames = [];
  if (projectId) {
    try {
      const { listSecretNames } = await import('../services/projectSecretsService.js');
      availableSecretNames = await listSecretNames(projectId);
    } catch (err) {
      console.warn(`[secrets] could not list names for system prompt: ${err.message}`);
    }
  }
  if (availableSecretNames.length > 0) {
    sections.push(
      `## Available secrets in this project\n\n` +
      `The user has set the following env vars in the workspace Secrets tab. Reference them as \`process.env.X\` in code; their values are injected into the preview sandbox at runtime. DO NOT log, print, or echo these values back to the user.\n\n` +
      availableSecretNames.map((n) => `- \`${n}\``).join('\n')
    );
  }

  // --- Skills (explicit pick, else keyword auto-match) ---
  // Skill bodies are appended to the system prompt. Lives in the dynamic
  // half so prompt content shifts don't invalidate the BASE_INSTRUCTIONS
  // cache.
  //
  // Two ways in, and explicit wins: skills the user attached in the prompt
  // bar are unambiguous intent, so they bypass both the keyword matcher and
  // the SKILLS_AUTOMATCH_ENABLED rollout flag. Auto-match stays gated behind
  // that flag — without it the catalog is reachable only via the /skills
  // page, the starter chips, and now the picker.
  try {
    const { matchSkillsForPrompt, renderSkillsSection, resolveExplicitSkills } =
      await import('./skills/loader.js');

    let skills = resolveExplicitSkills(explicitSkills);
    if (
      skills.length === 0 &&
      userPrompt &&
      (process.env.SKILLS_AUTOMATCH_ENABLED === '1' || process.env.SKILLS_AUTOMATCH_ENABLED === 'true')
    ) {
      skills = matchSkillsForPrompt(userPrompt, {
        surface: 'any',
        scaffold: scaffoldId || undefined,
        max: 2,
        availableEnvVars: availableSecretNames,
      });
    }

    const rendered = renderSkillsSection(skills, { availableEnvVars: availableSecretNames });
    if (rendered) sections.push(rendered);
  } catch (err) {
    console.warn(`[skills] injection failed: ${err.message}`);
  }

  // --- Design Director (industry-matched design direction for UI builds) ---
  // First builds only, matched on the owner's raw request. On a follow-up the
  // build prompt carries the whole project source, so a keyword match could
  // push a new palette into a one-line copy edit. Fires only on a confident
  // UI-product match. Kill-switch DESIGN_DIRECTOR_ENABLED=0.
  const directorPrompt = String(originalPrompt || userPrompt || '').trim();
  if (!isFollowUp && directorPrompt && process.env.DESIGN_DIRECTOR_ENABLED !== '0' && process.env.DESIGN_DIRECTOR_ENABLED !== 'false') {
    try {
      const { pickDirection, renderDirectionSection } = await import('./design/designDirector.js');
      const direction = pickDirection(directorPrompt, { scaffoldId: scaffoldId || undefined });
      const rendered = renderDirectionSection(direction, { scaffoldId });
      if (rendered) sections.push(rendered);
    } catch (err) {
      console.warn(`[design-director] failed: ${err.message}`);
    }
  }

  return {
    prompt: sections.join('\n\n---\n\n'),
    meta: { conventionsInjected, conventionsFile },
  };
}

/**
 * Load project-level instruction files (AGENTS.md, CODEX.md, etc.)
 * by walking from the project root upward to the git root.
 *
 * Mirrors Codex's project_doc.rs behavior:
 *   1. Find git root
 *   2. Walk each directory from git root → project root
 *   3. At each level, look for instruction files (first match wins)
 *   4. Concatenate all found files
 *
 * @param {string} projectRoot - Absolute path to project root
 * @returns {Promise<string|null>} Combined instructions or null
 */
async function loadProjectInstructions(projectRoot) {
  const root = path.resolve(projectRoot);
  const gitRoot = await findGitRoot(root);

  // Collect directories to search (from outermost to innermost)
  const searchDirs = [];
  if (gitRoot && gitRoot !== root) {
    // Walk from git root down to project root
    const relative = path.relative(gitRoot, root);
    const parts = relative.split(path.sep);
    let current = gitRoot;
    searchDirs.push(current);
    for (const part of parts) {
      current = path.join(current, part);
      searchDirs.push(current);
    }
  } else {
    searchDirs.push(root);
  }

  const sections = [];
  // Track the exact (path, content) pairs we incorporated so the F14b
  // hash covers everything that contributes to the system prompt — not
  // just the rendered output.
  const fingerprintEntries = [];
  let totalBytes = 0;

  for (const dir of searchDirs) {
    for (const filename of INSTRUCTION_FILES) {
      const filePath = path.join(dir, filename);
      try {
        const content = await fs.readFile(filePath, 'utf-8');
        if (!content.trim()) continue;

        // Respect size limit
        if (totalBytes + content.length > MAX_INSTRUCTIONS_BYTES) {
          const remaining = MAX_INSTRUCTIONS_BYTES - totalBytes;
          if (remaining > 500) {
            const truncated = content.slice(0, remaining) + '\n\n[... truncated ...]';
            sections.push(formatInstructionFile(dir, root, filename, truncated));
            fingerprintEntries.push([filePath, truncated]);
          }
          break;
        }

        sections.push(formatInstructionFile(dir, root, filename, content));
        fingerprintEntries.push([filePath, content]);
        totalBytes += content.length;
        break; // First match per directory wins
      } catch {
        // File doesn't exist — try next
      }
    }
  }

  // F14b: verify the loaded set against the session's first-seen hash.
  // First load establishes the baseline; subsequent diverging loads abort.
  const fingerprint = createHash('sha256');
  for (const [filePath, content] of fingerprintEntries) {
    fingerprint.update(filePath).update('\0').update(content).update('\0');
  }
  const currentHash = fingerprint.digest('hex');
  const expected = _instructionHashes.get(root);
  if (expected && expected !== currentHash) {
    log.warn('Instruction file tampering detected — refusing to load', {
      projectRoot: root, expected: expected.slice(0, 12), current: currentHash.slice(0, 12),
    });
    const err = new Error('Project instruction files changed mid-session — session aborted to prevent prompt injection. Restart the session to pick up legitimate edits.');
    err.code = 'INSTRUCTIONS_TAMPERED';
    throw err;
  }
  if (!expected) {
    _instructionHashes.set(root, currentHash);
  }

  return sections.length > 0 ? sections.join('\n\n') : null;
}

/**
 * Format a single instruction file for inclusion in the prompt.
 */
function formatInstructionFile(dir, projectRoot, filename, content) {
  const relDir = path.relative(projectRoot, dir) || '.';
  return `### ${filename} (${relDir})\n\n${content.trim()}`;
}

/**
 * Find the git root directory by walking up from the given path.
 * @param {string} startDir
 * @returns {Promise<string|null>}
 */
async function findGitRoot(startDir) {
  let current = startDir;
  while (current !== path.dirname(current)) {
    try {
      await fs.access(path.join(current, '.git'));
      return current;
    } catch {
      current = path.dirname(current);
    }
  }
  return null;
}

/**
 * Build environment context section.
 *
 * Beyond the obvious (cwd, platform, Node), we surface the load-bearing
 * facts the agent has historically gotten wrong without being told:
 *   - preview mode (proxy vs static) — driven by the manifest so there's
 *     no drift between what the runtime does and what the prompt claims
 *   - git state — the scaffold is already initialised and commits happen
 *     automatically on each successful turn
 *   - node_modules state — pre-baked, so `npm install` is usually wasted
 *   - CLI availability — avoids "ripgrep not available, falling back to
 *     grep" probes
 *   - runtime error loop — browser errors can re-enter the active turn as
 *     preview runtime feedback, so the agent can trust the preview is live
 *     without re-running a build to "check".
 */
function buildEnvironmentContext(projectRoot, manifest) {
  let previewMode;
  if (manifest?.previewMode === 'proxy') {
    previewMode = "proxy (preview runs the scaffold's dev server live — no `npm run build` needed during iteration)";
  } else if (manifest?.previewMode === 'static' && manifest?.previewCommand) {
    previewMode = 'Vite live preview during editing; final QA still builds and serves `dist/`';
  } else if (manifest?.previewMode === 'static') {
    previewMode = 'static (preview serves the project root directly — no build step, no `dist/`)';
  } else {
    previewMode = 'unknown';
  }

  const lines = [
    `- Working directory: ${projectRoot}`,
    `- Platform: ${process.platform}`,
    `- Node.js: ${process.version}`,
    `- Date: ${new Date().toISOString().split('T')[0]}`,
    `- Preview mode: ${previewMode}`,
    `- Git: already initialized. A commit is created automatically at the end of each successful turn, so you don't need to run \`git init\`, \`git add\`, or \`git commit\` yourself.`,
    `- Dependencies: the platform installs them from \`package.json\` in its build sandbox after you finish. Don't run \`npm install\`; add the dependency to \`package.json\`.`,
    `- Available CLI: \`node\`, \`npm\`, \`npx\`, \`git\`, \`curl\`, \`jq\`, \`grep\`. \`rg\` (ripgrep) and \`pnpm\` are not installed — use the \`search_files\` tool in place of \`rg\`, and \`npm\` in place of \`pnpm\`. **Do not install global CLIs** (\`npm install -g pnpm\` etc.) — it won't persist and you'll just waste turns.`,
    `- Runtime errors: when the user's browser shows JS/resource errors on the preview, they can flow into the active build as preview runtime feedback or arrive as \`previewErrors\` in a follow-up turn — you don't need to run the app yourself to check.`,
  ];

  return `## Environment\n\n${lines.join('\n')}`;
}

/**
 * Get the base instructions text (for testing or external use).
 * @returns {string}
 */
export function getBaseInstructions() {
  return BASE_INSTRUCTIONS;
}

/**
 * Load a user-authored context file (CONTEXT.md or RULES.md) from the project root.
 * Returns null if the file doesn't exist or is empty.
 *
 * @param {string} projectRoot - Absolute path to project root
 * @param {string} fileName - File to look for
 * @param {number} maxBytes - Maximum bytes to include
 * @returns {Promise<string|null>}
 */
async function loadUserContextFile(projectRoot, fileName, maxBytes) {
  const filePath = path.join(path.resolve(projectRoot), fileName);
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    if (!content.trim()) return null;
    if (content.length > maxBytes) {
      return content.slice(0, maxBytes) + '\n\n[... truncated ...]';
    }
    return content.trim();
  } catch {
    return null;
  }
}
