/**
 * Pure utility / formatter functions used across WS handler modules.
 * No side effects — these just transform data.
 */

/**
 * Format question answers as readable text for the Codex build prompt.
 */
export function formatAnswersAsText(answers) {
  if (typeof answers === 'string') return answers;

  const lines = ['Here are my answers to your questions:\n'];

  for (const [questionId, answer] of Object.entries(answers)) {
    if (Array.isArray(answer)) {
      lines.push(`- ${questionId}: ${answer.join(', ')}`);
    } else if (typeof answer === 'object' && answer !== null) {
      lines.push(`- ${questionId}: ${answer.label || answer.id || JSON.stringify(answer)}`);
    } else {
      lines.push(`- ${questionId}: ${answer}`);
    }
  }

  lines.push('\nPlease build the project based on these preferences. Create all necessary files.');

  return lines.join('\n');
}

/**
 * Extract feature descriptions from answers for the assistant-summary.
 */
export function extractFeatures(answers) {
  const features = [];

  for (const [, answer] of Object.entries(answers)) {
    if (Array.isArray(answer)) {
      features.push(...answer.map(String));
    } else if (typeof answer === 'string') {
      features.push(answer);
    } else if (answer?.label) {
      features.push(answer.label);
    }
  }

  return features.slice(0, 7); // Limit to 7 features
}

/**
 * Build a markdown section summarising previous follow-up turns so the Codex
 * agent knows what has already been changed.  Keeps the last 8 entries to
 * avoid blowing up the AGENTS.md token budget.
 */
export function buildHistorySection(session) {
  const history = session.followUpHistory;
  if (!history || history.length === 0) return '';

  // Keep only the most recent entries to stay within token budget
  const recent = history.slice(-8);
  const lines = recent.map((h, i) => {
    const files = Array.isArray(h.filesChanged) ? h.filesChanged.join(', ') : '';
    const sum = h.summary ? ` — ${h.summary}` : '';
    return `${i + 1}. "${h.prompt}"${files ? ` → changed: ${files}` : ''}${sum}`;
  });

  return `## Build History (previous follow-ups)\n${lines.join('\n')}\n`;
}

/**
 * Browser errors, validation warnings and the last build's failure, as one
 * "known problems" section of a follow-up prompt. These are the state the
 * model starts from, never the task: a follow-up that was told "the preview
 * has errors, fix them" spent five minutes on a pre-existing runtime error
 * before touching the change the user asked for (session 9f12533a). The
 * user's request leads; a known problem is fixed only when it blocks the
 * request, is a one-line fix, or is what the user asked about.
 */
export function formatErrorContext(session) {
  const parts = [];

  if (session.previewErrors && session.previewErrors.length > 0) {
    const lines = session.previewErrors.map((e, i) => {
      const loc = e.source ? ` at ${e.source}${e.line ? ':' + e.line : ''}${e.col ? ':' + e.col : ''}` : '';
      return `${i + 1}. [${e.type}] ${e.message}${loc}`;
    });
    parts.push(`Browser errors the preview reported before this request:\n${lines.join('\n')}`);
  }

  if (session.lastValidationWarnings && session.lastValidationWarnings.length > 0) {
    const lines = session.lastValidationWarnings.map((w, i) => `${i + 1}. ${w}`);
    parts.push(`Validation warnings from the last build:\n${lines.join('\n')}`);
  }

  // The most recent build-level outcome (aborted / max_turns / delivered
  // with an unrepaired runtime error) gives "fix it" or "continue" a concrete
  // target even when the browser reported nothing.
  if (session.lastBuildFailure && (Date.now() - session.lastBuildFailure.at < 30 * 60_000)) {
    parts.push(`The last build ended with reason \`${session.lastBuildFailure.reason}\`. ${session.lastBuildFailure.hint} If the request is to continue or fix that build, resume from the partial progress on disk.`);
  }

  if (parts.length === 0) return '';
  return `\n## Known problems in the current app (context, not the task)\n${parts.join('\n\n')}\n`;
}

/**
 * Build a compact conversation summary string for Glue fast-model calls.
 * Includes original prompt + last N follow-up exchanges so the fast model
 * has context about the entire conversation arc.
 */
export function buildConversationSummary(session, maxEntries = 8) {
  const parts = [];
  if (session.originalPrompt) {
    parts.push(`Original request: "${session.originalPrompt}"`);
  }
  const history = session.followUpHistory;
  if (history && history.length > 0) {
    const recent = history.slice(-maxEntries);
    const lines = recent.map(h => {
      const sum = h.summary ? ` → ${h.summary}` : '';
      return `- User: "${h.prompt}"${sum}`;
    });
    parts.push('Recent conversation:\n' + lines.join('\n'));
  }
  return parts.join('\n');
}

/**
 * Build an intent-specific enriched prompt for Codex based on the build type.
 * Each type emphasizes different instructions to guide Codex's approach.
 */
export function buildEnrichedPrompt({ prompt, fileList, convoBlock, errorContext, preFlightBlock, interpretation }) {
  const hasFullSource = preFlightBlock.includes('complete source');
  const hasPartialSource = preFlightBlock.includes('PARTIAL');

  const errorNote = errorContext
    ? `\n**Known problems (context):** The app currently has the problems listed under "Known problems" below. The user's request above is the task. Do the request first and completely; fix a listed problem only if it blocks the request or is a one-line fix in a file you are already editing. Never replace the request with error fixing; if a problem remains, name it in one sentence of your final message.\n${errorContext}\n`
    : '';

  // Pre-processor hint: Glue's interpreter boiled the user's words down
  // to a focused target + likely files. Frontier still sees the raw
  // user message (primary signal) — this is additive. Only include the
  // block if the interpreter was confident enough to be worth trusting.
  let interpretationBlock = '';
  if (interpretation && interpretation.confidence !== 'low' && interpretation.interpretation) {
    const filesLine = interpretation.likelyFiles?.length
      ? `\n**Likely target files (hint, not a command):** ${interpretation.likelyFiles.join(', ')}`
      : '';
    interpretationBlock = `\n**Focused interpretation:** ${interpretation.interpretation}${filesLine}\n`;
  }

  let editInstruction;
  if (hasFullSource) {
    editInstruction = `The COMPLETE source code of every project file is included below. Study the code, then use \`edit_file\` to make targeted changes. Do NOT rewrite entire files with \`write_file\` — use \`edit_file\` with the exact \`old_text\` from the source below.`;
  } else if (hasPartialSource) {
    editInstruction = `Source code for SOME project files is included below (not all — see "Files not shown" list). For files shown below, use \`edit_file\` with exact \`old_text\`. For files NOT shown, use \`read_file\` FIRST to see their contents before editing.`;
  } else {
    editInstruction = `Current files: ${fileList || 'none'}\nRead the files with \`read_file\` before editing.`;
  }

  return `## Follow-up change request

**User says:** "${prompt}"
${interpretationBlock}
${editInstruction}
${errorNote}${convoBlock}
### Instructions
1. Study the source code below carefully — it is the CURRENT state of the project
2. Identify exactly what needs to change to fulfill the user's request
3. Use \`edit_file\` with precise \`old_text\` matches to make surgical edits
4. For any file not shown below, use \`read_file\` first to see its current contents
5. Preserve all existing functionality — only change what the user asked for
6. Keep going until the change is fully complete
7. Trace every requested visible change to the runtime source of truth and make it survive a full reload. Existing localStorage, sessionStorage, IndexedDB, or backend records can override edited seed/default values. When that would hide the requested result for an existing user, add the narrowest versioned migration that preserves unrelated user data; never clear all persisted state as a shortcut.
${preFlightBlock}`;
}

/**
 * Build a structured Project State section from .codebase-metadata.json.
 *
 * This is the agent's "memory" that survives compaction — it encodes file
 * manifest with roles, build history timeline, user decisions, and (when
 * present) a mermaid architecture contract. The metadata is already persisted
 * by sessionManager; we just format it for injection into AGENTS.md.
 *
 * @param {object|null} metadata - Parsed .codebase-metadata.json
 * @param {object} session - Current session object
 * @returns {string} Markdown section (empty string if no metadata)
 */
export function buildProjectStateSection(metadata, session) {
  if (!metadata) return '';

  const parts = [];
  parts.push('## Project State (auto-generated — survives compaction)');
  parts.push('');

  // ── File manifest with build attribution ──
  const ledger = metadata.buildLedger || session.buildLedger || [];
  if (ledger.length > 0) {
    // Build a map: filePath → { createdTurn, lastModifiedTurn }
    const fileMap = new Map();
    for (let i = 0; i < ledger.length; i++) {
      const turn = i + 1;
      const files = ledger[i].filesChanged || [];
      for (const f of files) {
        if (!fileMap.has(f)) {
          fileMap.set(f, { created: turn, modified: turn });
        } else {
          fileMap.get(f).modified = turn;
        }
      }
    }

    if (fileMap.size > 0) {
      parts.push(`### Files (${fileMap.size})`);
      // Sort by creation order, cap at 40 for token budget
      const entries = [...fileMap.entries()].sort((a, b) => a[1].created - b[1].created);
      const capped = entries.slice(0, 40);
      for (const [file, info] of capped) {
        const mod = info.modified > info.created ? `, modified turn ${info.modified}` : '';
        parts.push(`- \`${file}\` (created turn ${info.created}${mod})`);
      }
      if (entries.length > 40) {
        parts.push(`- ... and ${entries.length - 40} more files`);
      }
      parts.push('');
    }
  }

  // ── Build timeline (compact) ──
  if (ledger.length > 0) {
    parts.push('### Build Timeline');
    // Keep last 10 entries for token budget
    const recent = ledger.slice(-10);
    const offset = ledger.length - recent.length;
    for (let i = 0; i < recent.length; i++) {
      const entry = recent[i];
      const turnNum = offset + i + 1;
      const fileCount = (entry.filesChanged || []).length;
      const model = entry.model || '?';
      const label = entry.isFollowUp ? 'follow-up' : 'initial build';
      parts.push(`- Turn ${turnNum}: ${label} (${model}) — ${fileCount} file${fileCount !== 1 ? 's' : ''}`);
    }
    parts.push('');
  }

  // ── Decisions (populated by compaction extraction — Step 3) ──
  const decisions = metadata.decisions || [];
  if (decisions.length > 0) {
    parts.push('### Decisions');
    for (const d of decisions.slice(-15)) { // cap at 15 most recent
      const affects = d.affects ? ` → affects: ${d.affects.join(', ')}` : '';
      parts.push(`- **${d.choice}** — ${d.reason}${affects}`);
    }
    parts.push('');
  }

  // ── Architecture contract (populated by mermaid generation — Step 2) ──
  const graph = metadata.architectureGraph || null;
  if (graph) {
    parts.push('### Architecture Contract');
    parts.push('If implementation diverges from this graph, the build has a structural error.');
    parts.push('```mermaid');
    parts.push(graph);
    parts.push('```');

    // Surface divergences from the last build if any
    const divs = metadata.architectureDivergences || [];
    if (divs.length > 0) {
      parts.push('');
      parts.push('**⚠ Structural divergences detected after last build:**');
      for (const d of divs) {
        const label = d.type === 'added' ? 'New dependency' : 'Removed dependency';
        parts.push(`- ${label}: ${d.edge}`);
      }
      parts.push('Review these changes — update the contract if intentional, or fix if accidental.');
    }
    parts.push('');
  }

  // Only emit section if we have actual content beyond the header
  return parts.length > 2 ? parts.join('\n') + '\n' : '';
}

/**
 * Get platform constraints text based on project type.
 */
export function getPlatformConstraints(projectType) {
  switch (projectType) {
    case 'built-frontend':
      return `## Platform Constraints
This project uses a frontend framework with a build step.

- Use any framework: React, Vue, Svelte, Angular — whatever fits the project
- Use Vite as the build tool (preferred) or any bundler
- After writing source code, run \`npm install\` then \`npm run build\`
- The \`dist/\` folder is served statically for preview — do NOT start a dev server
- Do NOT run \`npm start\`, \`npm run dev\`, \`vite dev\`, or any dev server command
- The build must produce \`dist/index.html\` as the entry point
- If the build fails, read the error output and fix it before moving on`;

    case 'node-backend':
      return `## Platform Constraints
This project is a Node.js backend server.

- Write a server using Express, Fastify, or any Node.js framework
- The server MUST listen on the port from \`process.env.PORT\` (the system assigns a port)
- Run \`npm install\` to install dependencies
- Do NOT start the server yourself — the system will start it after the build completes
- Include a \`package.json\` with a \`"main"\` field pointing to the entry file (e.g. \`"main": "server.js"\`)
- The server should respond to GET / with something meaningful (health check or landing page)`;

    case 'nextjs':
      return `## Platform Constraints
This project uses Next.js (App Router).

- Use Next.js 14+ with the App Router (\`app/\` directory)
- Run \`npx create-next-app@latest . --yes --app --src-dir --tailwind --eslint\` to scaffold, OR manually set up package.json with \`next\`, \`react\`, \`react-dom\`
- After writing source code, run \`npm install\` then \`npm run build\` (\`next build\`)
- Do NOT run \`npm run dev\` or \`next dev\` — the system will run \`next start\` after the build completes
- The server MUST listen on the port from \`process.env.PORT\` — set this in package.json scripts: \`"start": "next start -p $PORT"\`
- API routes go in \`app/api/\` directory
- Use Server Components by default, add \`'use client'\` only when needed
- If the build fails, read the error output and fix it before moving on`;

    case 'fullstack':
      return `## Platform Constraints
This is a full-stack project with a frontend framework and a Node.js backend.

**Frontend:**
- Use any framework: React, Vue, Svelte — with Vite as the build tool
- After writing source code, run \`npm install && npm run build\` in the frontend directory
- The \`dist/\` folder is served statically for preview
- Do NOT start a frontend dev server

**Backend:**
- Write a server using Express, Fastify, or any Node.js framework
- The server MUST listen on the port from \`process.env.PORT\`
- Do NOT start the server yourself — the system will start it after the build
- Include a \`package.json\` with a \`"main"\` field pointing to the entry file
- If serving a single-page app, the backend should serve the frontend \`dist/\` files AND the API routes`;

    default: // 'static' or auto-detected
      return `## Platform Capabilities
You have full shell access and can use any web technology.

- For simple sites: vanilla HTML/CSS/JS served as static files
- For complex apps: use React, Vue, Svelte, etc. with Vite — run \`npm install && npm run build\`, dist/ is served
- CDN libraries are always fine: Tailwind CDN, Alpine.js, HTMX, Three.js, Chart.js, GSAP, Anime.js, etc.
- Choose the best approach for the project — don't default to vanilla if a framework would be better
- Every HTML entry point needs: \`<!DOCTYPE html>\`, charset meta, viewport meta`;
  }
}
