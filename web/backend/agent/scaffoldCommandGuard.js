/**
 * Scaffold-aware Command Guard
 *
 * Pure-decision policy for the agentLoop's `beforeToolCall` hook. Refuses
 * shell commands that are known to collide with the running scaffold's
 * preview mode — most importantly, blocks model-invoked production builds.
 * The platform owns final verification for every managed scaffold; letting
 * the model run the same build first wastes turns, and for proxy-mode
 * scaffolds it can also wipe the dev server's HMR cache.
 *
 * The repair prompt also tells the model not to run these commands, but
 * prompt directives are not enforcement. This is the enforcement layer.
 *
 * Contract: pass to agentLoop's `beforeToolCall` option. Returns either
 * `null` (no opinion, allow) or `{ allow: false, message, reason }` to
 * refuse. The model sees `message` as the tool result and learns from
 * it within the same turn.
 */

import { createLogger } from '../lib/logger.js';
import { buildRunFor } from './buildRun.js';
import { getScaffold } from '../services/scaffoldRegistry.js';

const log = createLogger('ScaffoldCommandGuard');

/**
 * Whether the scaffold runs in proxy preview mode (its manifest's
 * previewMode). Kept for the more specific refusal reason, even though all
 * managed scaffolds now defer production builds to platform validation.
 */
function isProxyModeScaffold(scaffoldId) {
  return getScaffold(scaffoldId)?.manifest.previewMode === 'proxy';
}

/**
 * Project types that run proxy preview mode, for legacy paths that don't
 * carry a scaffoldId.
 */
const PROXY_MODE_PROJECT_TYPES = new Set([
  'nextjs',
]);

/**
 * Patterns that apply regardless of scaffold — these are the
 * "platform-wide truths" the system prompt asserts but the model
 * sometimes ignores. The N=10 baseline sweep on 2026-05-08 caught
 * MiniMax-M2.7 on the codebase proxy spending a 223s, 35-shell-call
 * turn on the toolchain, where the actual fix was 1-2 lines of TS:
 *
 *   1. tsc --noEmit reports type errors
 *   2. model decides "TS is broken, reinstall it"
 *   3. `npm install typescript --save-dev`            → exit 0
 *   4. error persists → `npm install typescript@5.3.3 --save-dev --force`
 *   5. error persists → `npm cache clean && npm install ...`
 *   6. error persists → `npm pack typescript && tar -xzf && mv ...`
 *
 * Each step "succeeded" but didn't fix anything. The pre-installed
 * node_modules contract is platform truth; explicit-package npm/pnpm/
 * yarn/bun installs are blocked here so the model has to fix the
 * source instead. Bare `npm install` (resync from package.json)
 * stays allowed — the model can edit package.json then resync.
 */
const SCAFFOLD_AGNOSTIC_PATTERNS = [
  {
    // npm install <pkg>           — explicit package name
    // npm install <pkg>@<ver>     — pinned version
    // npm install --save-dev <pkg> — flags before pkg
    // npm install <pkg> --force   — flags after pkg
    // Allowed:
    //   npm install                — resync from package.json (no args)
    //   npm install --omit=dev     — flags only
    re: /\bnpm\s+(?:--?[\w@:.=\/-]+\s+)*install\s+(?:--?[\w@:.=\/-]+\s+)*[@\w][\w@.\/-]/,
    label: 'npm install <pkg>',
    why: "the pre-installed node_modules is the contract; reinstalling packages doesn't fix code errors",
    fix: 'If you genuinely need a new dep, add it to `package.json`\'s `dependencies` block, then run bare `npm install` (no package arg) to sync. If a build/test/typecheck is failing, fix the SOURCE — type errors, missing imports, wrong function args. The toolchain is not the bug.',
    // Allow the first N installs per session — real users prompt for
    // animations / icon kits / etc. that legitimately need 1-3 extra
    // packages (framer-motion, lucide-react, react-icons). Beyond this
    // cap we're back to the thrash-pattern of reinstalling the same
    // package 5 times, which is what the guard was designed for.
    // 2026-05-13 user report: GUI build "build referral rewards engine"
    // flunked QA because guard refused `npm install framer-motion
    // lucide-react`. Hard cap was the wrong design; soft cap is right.
    softCap: 5,
  },
  {
    re: /\bpnpm\s+(?:add|install|i)\s+(?:--?[\w@:.=\/-]+\s+)*[@\w][\w@.\/-]/,
    label: 'pnpm add/install <pkg>',
    why: "the pre-installed node_modules is the contract; reinstalling packages doesn't fix code errors",
    fix: 'Edit `package.json` and run bare `npm install`, or fix the source error directly.',
  },
  {
    re: /\byarn\s+(?:add|install)\s+(?:--?[\w@:.=\/-]+\s+)*[@\w][\w@.\/-]/,
    label: 'yarn add/install <pkg>',
    why: "the pre-installed node_modules is the contract; reinstalling packages doesn't fix code errors",
    fix: 'Edit `package.json` and run bare `npm install`, or fix the source error directly.',
  },
  {
    re: /\bbun\s+(?:add|install)\s+(?:--?[\w@:.=\/-]+\s+)*[@\w][\w@.\/-]/,
    label: 'bun add/install <pkg>',
    why: "the pre-installed node_modules is the contract; reinstalling packages doesn't fix code errors",
    fix: 'Edit `package.json` and run bare `npm install`, or fix the source error directly.',
  },
  {
    re: /\bnpm\s+(?:--?[\w@:.=\/-]+\s+)*install\s+(?:--?[\w@:.=\/-]+\s+)*--force\b/,
    label: 'npm install --force',
    why: "--force is the model's last-resort hammer when something doesn't work; on this platform it's a tell that the model is debugging the toolchain instead of the code",
    fix: 'Stop and re-read the actual error message. The fix is in source files, not in install flags.',
  },
  {
    re: /\bnpm\s+cache\s+clean\b/,
    label: 'npm cache clean',
    why: 'cache clean only matters if you suspect a corrupted local cache, which never happens on the platform — this is a "throw stuff at the wall" command',
    fix: 'Re-read the error from the failing build/test/typecheck and fix the source.',
  },
];

/**
 * Patterns that match build-collision shell commands. Each pattern is a
 * RegExp that matches the offending command shape. The model regularly
 * tries variations like `cd apps/www && next build` or `npm --prefix=...
 * run build`, so the patterns must be permissive on the surrounding
 * context but specific on the offending substring.
 */
const COLLISION_PATTERNS = [
  {
    re: /\b(?:next|npx\s+next)\s+build\b/,
    label: 'next build',
    why: 'collides with the running `next dev` HMR cache and produces script-load failures',
  },
  {
    re: /\bnpm\s+(?:--[a-z-]+(?:=\S+)?\s+)*run\s+build\b/,
    label: 'npm run build',
    why: 'the platform runs the production build after the agent finishes; doing it here duplicates validation and burns the build budget',
  },
  {
    re: /\bpnpm\s+(?:--[a-z-]+(?:=\S+)?\s+)*(?:run\s+)?build\b/,
    label: 'pnpm build',
    why: 'the platform runs the production build after the agent finishes; doing it here duplicates validation and burns the build budget',
  },
  {
    re: /\byarn\s+build\b/,
    label: 'yarn build',
    why: 'the platform runs the production build after the agent finishes; doing it here duplicates validation and burns the build budget',
  },
  {
    re: /\bbun\s+(?:run\s+)?build\b/,
    label: 'bun build',
    why: 'the platform runs the production build after the agent finishes; doing it here duplicates validation and burns the build budget',
  },
  {
    re: /\brm\s+(?:-\w+\s+)*(?:apps\/[\w-]+\/)?\.next\b/,
    label: 'rm -rf .next',
    why: 'nuking the dev server\'s build cache mid-flight is the proximate cause of the script-load loop',
  },
  {
    re: /\brm\s+(?:-\w+\s+)*(?:apps\/[\w-]+\/)?dist\b/,
    label: 'rm -rf dist',
    why: 'on dev-server scaffolds dist/ is irrelevant; deleting it indicates the model is on the wrong path',
  },
];

/**
 * Decide whether a tool call should be blocked for the given session.
 * Returns null to allow, or a refusal object to block.
 *
 * @param {object} session - Session entry with scaffoldId and/or projectType
 * @param {object} toolCall - { name, args } from the agent
 * @param {object} [run] - The build run whose soft-cap counters apply; the
 *   session's current run when omitted.
 * @returns {null | { allow: false, reason: string, message: string }}
 */
export function decideCommandPolicy(session, { name, args }, run = buildRunFor(session)) {
  if (name !== 'shell') return null;
  if (!args || typeof args.command !== 'string') return null;

  const scaffoldId = session?.scaffoldId;
  const projectType = session?.projectType;
  const command = args.command;

  // Scaffold-agnostic rules first — these apply regardless of which
  // scaffold is running. Reinstalling packages, cache cleaning, and
  // --force flags are the model's "fix the toolchain" tell that
  // bites every scaffold equally.
  for (const pattern of SCAFFOLD_AGNOSTIC_PATTERNS) {
    if (!pattern.re.test(command)) continue;
    // Soft-capped patterns: allow the first N matches per build, then
    // start refusing. This distinguishes "model needs framer-motion for
    // an animation prompt" (legitimate, ~1-3 installs) from "model is
    // thrashing on TypeScript types" (>5 reinstalls of the same pkg).
    if (pattern.softCap && typeof pattern.softCap === 'number') {
      if (/\s--force\b/.test(command) || /\bnpm\s+cache\s+clean\b/.test(command)) {
        // Dangerous install variants are never part of the legitimate
        // "add a small dependency" path the soft cap permits.
      } else {
      const counters = run ? (run.guards ??= {}) : {};
      const counterKey = `agnostic:`;
      const used = counters[counterKey] || 0;
      if (used < pattern.softCap) {
        counters[counterKey] = used + 1;
        log.info('Allowed under soft-cap', {
          scaffoldId,
          projectType,
          command: command.slice(0, 200),
          pattern: pattern.label,
          used: used + 1,
          cap: pattern.softCap,
        });
        // Allow this call — fall through and let other patterns check it.
        continue;
      }
      }
      // Cap exceeded — fall through to the refusal block below.
    }
    const message = [
      `REFUSED: \`${pattern.label}\` is blocked because ${pattern.why}.`,
      ``,
      `What to do instead:`,
      pattern.fix,
    ].join('\n');
    log.info('Refused scaffold-agnostic command', {
      scaffoldId,
      projectType,
      command: command.slice(0, 200),
      pattern: pattern.label,
    });
    return {
      allow: false,
      reason: `package-install:${pattern.label.replace(/[^a-z0-9]+/gi, '-')}`,
      message,
    };
  }

  const isManagedBuild = Boolean(scaffoldId || projectType);
  if (!isManagedBuild) return null;

  const isProxyMode = isProxyModeScaffold(scaffoldId)
    || PROXY_MODE_PROJECT_TYPES.has(projectType);

  for (const pattern of COLLISION_PATTERNS) {
    if (pattern.re.test(command)) {
      const scope = scaffoldId || projectType;
      const why = isProxyMode
        ? pattern.why
        : pattern.label.startsWith('rm -rf')
          ? pattern.why
          : 'the platform runs final verification after the agent finishes; repeating it here wastes model time and tokens';
      const message = [
        `REFUSED: \`${pattern.label}\` is blocked for scaffold "${scope}" because ${why}.`,
        ``,
        `What to do instead:`,
        `1. Run \`npm run codebase:check\` — it names the broken scaffold invariant in plain English.`,
        `2. Read the failing source file (your existing page/layout entry under \`app/\` or \`pages/\`, plus relevant components) and fix it directly.`,
        `3. The dev server hot-reloads; the platform handles verification. You don't need to run a build.`,
        ``,
        `If you genuinely need a production build (publish/deploy path, not repair), the platform invokes it for you. The model should never run it.`,
      ].join('\n');
      log.info('Refused build-collision command', {
        scaffoldId,
        projectType,
        command: command.slice(0, 200),
        pattern: pattern.label,
      });
      return {
        allow: false,
        reason: `build-collision:${pattern.label.replace(/\s+/g, '-')}`,
        message,
      };
    }
  }

  return null;
}

/**
 * Build a beforeToolCall hook bound to a session. Returned hook matches
 * agentLoop's `beforeToolCall(toolCall)` signature.
 *
 * @param {object} session
 * @param {object} [run] - The build run the counters belong to.
 * @returns {(toolCall: { name: string, args: object }) => null | object}
 */
export function createCommandGuardHook(session, run = buildRunFor(session)) {
  return (toolCall) => decideCommandPolicy(session, toolCall, run);
}
