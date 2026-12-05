/**
 * AGENTS.md generation module.
 *
 * Before each build the platform refreshes a marked "Platform notes" section
 * in the project's root AGENTS.md: the brief, what the sandbox really allows
 * (read from the scaffold manifest), the backend situation, and the
 * structured project state that survives compaction.
 *
 * The section is appended to — never replaces — the scaffold's own root
 * AGENTS.md, which for Base and game scaffolds is a binding contract. On
 * later builds only the marked section is rewritten.
 */
import { promises as fs } from 'fs';
import path from 'path';
import {
  buildHistorySection,
  buildProjectStateSection,
  formatErrorContext,
  getPlatformConstraints,
} from './formatters.js';
import { readMetadata } from '../lib/metadata.js';
import { planNeedsBackend, detectBackendNeeds } from '../lib/trailbaseOrchestrator.js';
import { resetInstructionHash } from '../agent/systemPrompt.js';
import { buildOwnerContextSection } from '../agent/projectContext.js';
import { loadProjectManifest } from '../agent/scaffoldManifest.js';
import { getBackendToolDefinitions } from '../agent/toolDefinitions.js';
import { ensureBackendCapability } from '../lib/backendCapability.js';

export const PLATFORM_NOTES_START = '<!-- codebase:platform-notes:start -->';
export const PLATFORM_NOTES_END = '<!-- codebase:platform-notes:end -->';
/** Opening of the file this module used to overwrite AGENTS.md with. */
const LEGACY_GENERATED_PREFIX = '# Agent Instructions\n\nYou are a developer building a web project.';
const MAX_BRIEF_CHARS = 2_000;

function code(value) {
  return `\`${value}\``;
}

/**
 * What the sandbox allows, stated from the scaffold manifest rather than
 * assumed. Legacy projects without a manifest keep the project-type notes.
 */
export function environmentSection(manifest, projectType) {
  const lines = [
    '## Environment (what this sandbox allows)',
    '',
    '- **Files:** use the file tools (`read_file`, `write_file`, `edit_file`, `list_files`, `search_files`). Root `AGENTS.md`, `CONTEXT.md`, `RULES.md`, and everything under `.codebase/` are platform-managed and read-only.',
    '- **Shell:** runs project commands inside a sandbox. Its network reaches the npm registry only, so `curl` to other hosts fails. The preview has no outbound network for fonts.',
    '- **Git:** already initialized; the platform commits each turn. Do not run `git init`, `git add`, or `git commit`.',
  ];
  if (!manifest) {
    lines.push('', getPlatformConstraints(projectType).replace(/^## Platform Constraints\n/, '').trim());
    return lines.join('\n');
  }
  if (!manifest.buildCommand) {
    lines.push('- **Dependencies:** none. This scaffold has no build step and no npm packages; do not add packages, a bundler, or build scripts. Follow the scaffold rules for loading code.');
  } else if (manifest.preinstalledModules) {
    lines.push('- **Dependencies:** `node_modules` is pre-installed. Add a package only when a feature needs it: edit `package.json`, then run bare `npm install`. Never pin-and-force a version.');
  } else {
    lines.push('- **Dependencies:** installed from `package.json` before the build. Add a package only when a feature needs it: edit `package.json`, then run bare `npm install`. Never pin-and-force a version.');
  }
  if (manifest.buildCommand) {
    lines.push(`- **Build:** ${code(manifest.buildCommand)} → ${code(manifest.buildOutput || 'dist')}. The platform runs it during validation.`);
  }
  if (manifest.checkCommand) {
    lines.push(`- **Check:** ${code(manifest.checkCommand)} names any broken scaffold invariant.`);
  }
  if (Array.isArray(manifest.editableFiles) && manifest.editableFiles.length > 0) {
    lines.push(`- **Yours to edit:** ${manifest.editableFiles.map(code).join(', ')}, plus new files.`);
  }
  if (Array.isArray(manifest.guardedFiles) && manifest.guardedFiles.length > 0) {
    lines.push(`- **Guarded (change only when essential):** ${manifest.guardedFiles.map(code).join(', ')}.`);
  }
  return lines.join('\n');
}

async function backendToolsOffered(session) {
  if (getBackendToolDefinitions({ session }).length === 0) return false;
  // Cached per process; a broken admin route must not be promised here.
  return (await ensureBackendCapability()) && getBackendToolDefinitions({ session }).length > 0;
}

/**
 * A platform failure latches the backend off for the build that hit it. The
 * next build re-checks the (cached) capability: once the platform is back the
 * latch is cleared so the instructions and the offered tools agree again.
 */
async function sessionBackendLatched(session) {
  if (session.backendUnavailable !== true) return false;
  if (!(await ensureBackendCapability())) return true;
  session.backendUnavailable = undefined;
  return false;
}

async function backendSection(session) {
  if (session.backendUrl && !(await sessionBackendLatched(session))) return TRAILBASE_SECTION(session.backendUrl);
  const suggestsBackend = session.currentPlan
    ? planNeedsBackend(session.currentPlan)
    : detectBackendNeeds(session.originalPrompt || '');
  if (!suggestsBackend) return '';
  if (await backendToolsOffered(session)) {
    return `## Data

This request implies stored data. Use the backend tools (\`backend_provision\` and friends, see Backend Tools) instead of installing a database library.`;
  }
  return `## Data

This request implies stored data, but this project has no backend. Build it frontend-only: keep data in \`localStorage\`, where it persists in this browser only, and say so plainly in the UI copy or your summary (for example, that saved items stay on this device). Do not install Prisma, Drizzle, Postgres, Mongo, or any other database as a substitute, and do not claim the user can enable a backend in settings.`;
}

function TRAILBASE_SECTION(backendUrl) {
  return `## Backend API (TrailBase)

Your app has a backend at: **${backendUrl}**

CRITICAL: Do NOT set up your own database. Do NOT install PostgreSQL, MongoDB, MySQL, SQLite, Prisma, Drizzle, Mongoose, or any database driver. Do NOT create an Express or Fastify server for data storage. Your backend is already running and ready to use.

### Install
\`\`\`
npm install trailbase
\`\`\`

### Initialize once, reuse everywhere
Create \`src/lib/backend.ts\` (or \`.js\`) and export a single shared client:
\`\`\`js
// src/lib/backend.ts
import { initClient } from "trailbase";
export const backend = initClient("${backendUrl}");
\`\`\`

Import \`backend\` from that module everywhere — don't \`initClient()\` in multiple files.

### Authentication
\`\`\`js
await backend.login("user@example.com", "password");
const user = backend.user(); // null if not logged in
await backend.logout();
\`\`\`

**Protected routes / gated UI:** read \`backend.user()\` on mount. If null, render a login form. Do NOT roll your own JWT/session logic — the SDK does it.

### Database (CRUD)
Collections are auto-created on first write — you never run migrations.
\`\`\`js
const todos = backend.records("todos");
const created = await todos.create({ title: "Buy milk", done: false });
const one = await todos.read(created.id);
const page = await todos.list({ filter: { done: false }, limit: 20, offset: 0, order: ["-created_at"] });
await todos.update(id, { done: true });
await todos.delete(id);
\`\`\`

Always scope user-owned data by including \`user_id: user.id\` on create, and filter by it on list. TrailBase does not enforce this for you.

### File Storage
\`\`\`js
const upload = await backend.files().upload("avatars", fileBlob);
const url = backend.files().url("avatars", upload.id);
\`\`\`

### Error handling
The SDK throws on non-2xx responses. Wrap calls that touch the network and surface errors in the UI (toast, inline message) — never swallow them silently.`;
}

/**
 * Put the platform section into an AGENTS.md: replace a previous section,
 * replace a legacy platform-written file wholesale, or append to the
 * scaffold's own file.
 */
export function mergeAgentsMd(existing, section) {
  const block = `${PLATFORM_NOTES_START}\n${section.trim()}\n${PLATFORM_NOTES_END}`;
  const current = String(existing || '');
  const start = current.indexOf(PLATFORM_NOTES_START);
  const end = current.indexOf(PLATFORM_NOTES_END);
  if (start !== -1 && end > start) {
    return `${current.slice(0, start)}${block}${current.slice(end + PLATFORM_NOTES_END.length)}`;
  }
  if (!current.trim() || current.startsWith(LEGACY_GENERATED_PREFIX)) {
    return `# Agent Instructions\n\n${block}\n`;
  }
  return `${current.trimEnd()}\n\n${block}\n`;
}

export async function buildPlatformNotes(session) {
  const manifest = await loadProjectManifest(session.projectDir);
  const metadata = await readMetadata(session.projectDir).catch(() => null);

  let fileTree = '';
  try {
    const entries = await fs.readdir(session.projectDir, { withFileTypes: true });
    const files = entries
      .filter((e) => e.isFile() && !e.name.startsWith('.') && e.name !== 'AGENTS.md' && e.name !== 'plan.md')
      .map((e) => e.name);
    if (files.length > 0) fileTree = files.join(', ');
  } catch { /* ignore */ }

  const brief = String(session.originalPrompt || '').trim();
  const stateSection = buildProjectStateSection(metadata, session);
  // Cache for memory-aware compaction — agentLoop reads this to tell the
  // summarizer what's already captured so it doesn't repeat it.
  if (stateSection) session._projectState = stateSection;

  return [
    '## Platform notes (refreshed by the platform before each build)',
    '',
    '### Project brief',
    brief ? (brief.length > MAX_BRIEF_CHARS ? `${brief.slice(0, MAX_BRIEF_CHARS)}…` : brief) : 'Web project',
    '',
    environmentSection(manifest, session.projectType || 'static'),
    '',
    await backendSection(session),
    fileTree ? `## Current Files\n${fileTree}\n` : '',
    buildHistorySection(session),
    formatErrorContext(session),
    stateSection || '',
  ].filter((part) => part !== '').join('\n');
}

/**
 * Refresh the platform section of AGENTS.md and seed CONTEXT.md / RULES.md.
 */
export async function writeAgentsMd(session) {
  if (!session.projectDir) return;

  const file = path.join(session.projectDir, 'AGENTS.md');
  try {
    const section = await buildPlatformNotes(session);
    const existing = await fs.readFile(file, 'utf-8').catch(() => '');
    await fs.writeFile(file, mergeAgentsMd(existing, section), 'utf-8');
    // This write is the platform's own pre-build context refresh, and its
    // `## Current Files` section changes whenever the project gains a file.
    // F14b hashes the instruction set on first load and aborts the session
    // when it later diverges — so without dropping the baseline here, the
    // guard reads our own refresh as prompt injection and every build after
    // the first dies with INSTRUCTIONS_TAMPERED before the agent loop runs.
    // Re-baselining on this line keeps the guard covering what it is for:
    // a change to AGENTS.md that the platform did not make.
    resetInstructionHash(session.projectDir);
  } catch (err) {
    console.warn(`[WS] Failed to write AGENTS.md: ${err.message}`);
  }

  // Seed user-authored context files if they don't exist yet.
  // These are templates that the user can edit to guide the agent.
  await seedContextFile(session.projectDir, 'CONTEXT.md', buildOwnerContextSection({ prompt: session.originalPrompt, qaHistory: session.qaHistory }));

  await seedContextFile(session.projectDir, 'RULES.md', buildRulesContent(session));
}

/**
 * Build RULES.md content from QA answers.
 *
 * @param {object} session
 * @returns {string}
 */
function buildRulesContent(session) {
  const qa = session.qaHistory || [];
  if (qa.length === 0) {
    return `# Project Rules

<!-- Define coding standards and constraints the AI should follow. -->
<!-- The agent reads this on every build alongside AGENTS.md. -->
<!-- Edit this file to add your own rules — the AI will respect them. -->

## Coding Standards


## Things to Avoid


## Patterns to Follow

`;
  }

  // Extract structured preferences from QA answers
  const lines = ['# Project Rules'];
  lines.push('');
  lines.push('<!-- Auto-generated from your build preferences. Edit freely — the AI reads this on every build. -->');
  lines.push('');

  // Categorize QA into sections
  const preferences = [];
  const constraints = [];
  const patterns = [];

  for (const qa_entry of qa) {
    const q = (qa_entry.questionText || '').toLowerCase();
    const a = qa_entry.answer || '';

    // Safely stringify any answer shape: string, array, object with label/id, etc.
    let aStr;
    if (typeof a === 'string') {
      aStr = a;
    } else if (Array.isArray(a)) {
      aStr = a.map(v => (typeof v === 'object' && v !== null) ? (v.label || v.id || JSON.stringify(v)) : String(v)).join(', ');
    } else if (typeof a === 'object' && a !== null) {
      aStr = a.label || a.id || a.value || JSON.stringify(a);
    } else {
      aStr = String(a);
    }

    if (!aStr.trim() || aStr === 'undefined' || aStr === 'null') continue;

    // Classify by question content keywords
    const isConstraint = /\b(avoid|don't|do not|never|dislike|hate|without)\b/.test(q);
    const isPattern = /\b(pattern|structure|architecture|framework|stack|layout|approach|convention)\b/.test(q);
    const isDesign = /\b(style|design|aesthetic|theme|color|font|look|feel|mood|vibe)\b/.test(q);

    if (isConstraint) {
      constraints.push(`- ${aStr}`);
    } else if (isPattern) {
      patterns.push(`- ${aStr}`);
    } else if (isDesign) {
      preferences.push(`- ${aStr}`);
    } else {
      preferences.push(`- ${qa_entry.questionText}: ${aStr}`);
    }
  }

  if (preferences.length > 0) {
    lines.push('## Preferences');
    lines.push(...preferences);
    lines.push('');
  }

  if (constraints.length > 0) {
    lines.push('## Things to Avoid');
    lines.push(...constraints);
    lines.push('');
  }

  if (patterns.length > 0) {
    lines.push('## Patterns to Follow');
    lines.push(...patterns);
    lines.push('');
  }

  // Always include editable sections at the bottom
  if (preferences.length === 0 && constraints.length === 0 && patterns.length === 0) {
    // QA answers existed but were all empty — fall back to generic sections
    lines.push('## Coding Standards');
    lines.push('');
    lines.push('## Things to Avoid');
    lines.push('');
    lines.push('## Patterns to Follow');
    lines.push('');
  }

  return lines.join('\n') + '\n';
}

/**
 * Seed a context file in the project directory if it doesn't already exist.
 * @param {string} projectDir
 * @param {string} fileName
 * @param {string} templateContent
 */
async function seedContextFile(projectDir, fileName, templateContent) {
  const filePath = path.join(projectDir, fileName);
  try {
    await fs.access(filePath);
    // File already exists — don't overwrite
  } catch {
    // File doesn't exist — create it
    try {
      await fs.writeFile(filePath, templateContent, 'utf-8');
    } catch (err) {
      console.warn(`[WS] Failed to seed ${fileName}: ${err.message}`);
    }
  }
}
