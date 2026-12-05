/**
 * Scaffold Baseline Preview
 *
 * Open-model design: the build pipeline cannot depend on any specific LLM
 * choosing to call write_file at the right moment. To guarantee a working
 * preview within seconds — even if the model loops in plan-mode, replies
 * with text only, or refuses to use tools — we ship the freshly-cloned
 * scaffold AS the baseline preview before the agent loop runs. The LLM's
 * customizations land on top via the existing post-build validate→
 * setPreviewState path.
 *
 * Two modes:
 *   - STATIC (scaffold-vanilla and future no-build scaffolds): the cloned scaffold is already runnable
 *     as files-on-disk; we just validate and write previewState 'ready'
 *     with proxyMode=false. Backend serves dist/index.html via
 *     /preview/:projectId/.
 *   - DEV-SERVER: the scaffold manifest declares previewCommand, so we
 *     spawn that dev server on an allocated port and write
 *     previewState 'ready' with proxyMode=true + proxyPort. The agent's
 *     subsequent file edits hot-reload through that dev server — the
 *     user sees live changes as the LLM writes, not after a final build.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { loadProjectManifest, loadScaffoldManifest } from './scaffoldManifest.js';
import { projectTypeOf } from '../services/scaffoldRegistry.js';

/**
 * Guard against the "sh: 1: vite: not found" (exit 127) baseline crash.
 *
 * The dev-server branch spawns `npm run dev` (→ vite/next/etc) on the freshly
 * cloned scaffold. The clone copies the scaffold's pre-baked node_modules, but
 * if that copy is missing/empty (clone only warns, doesn't fail) the dev
 * binary isn't on PATH and the process exits 127 — leaving a dead preview port
 * that the proxy then 404/502/504s on. We check the binary exists first; if
 * not, we defer to the post-LLM build path which runs `npm install` and can
 * then serve a working preview, rather than shipping a doomed dev server.
 *
 * Returns { ready: true } or { ready: false, binary } so the caller can log
 * precisely what was missing.
 */
function devServerBinaryReady(projectDir, manifest) {
  const binDir = path.join(projectDir, 'node_modules', '.bin');
  if (!existsSync(binDir)) return { ready: false, binary: '(node_modules/.bin missing)' };

  // Resolve the actual binary. previewCommand is typically
  // "npm run dev -- --host ... --port $PORT"; the real binary lives in the
  // package.json "dev" script. Fall back to the first command token.
  const cmd = String(manifest.previewCommand || '').trim();
  let binary = null;
  const npmRun = cmd.match(/^npm\s+run\s+(\S+)/);
  if (npmRun) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(projectDir, 'package.json'), 'utf8'));
      const script = pkg?.scripts?.[npmRun[1]] || '';
      binary = script.trim().split(/\s+/)[0] || null;
    } catch { /* fall through to dir-non-empty check */ }
  } else if (cmd) {
    binary = cmd.split(/\s+/)[0];
  }

  if (binary && !binary.includes('/')) {
    if (existsSync(path.join(binDir, binary))) return { ready: true };
    return { ready: false, binary };
  }

  // Couldn't resolve a specific binary — accept a non-empty .bin as proxy for
  // "deps installed", reject an empty one.
  try {
    return readdirSync(binDir).length > 0
      ? { ready: true }
      : { ready: false, binary: '(node_modules/.bin empty)' };
  } catch {
    return { ready: false, binary: '(node_modules/.bin unreadable)' };
  }
}

/**
 * @param {{
 *   projectId: string,
 *   projectDir: string,
 *   scaffoldId: string | null | undefined,
 *   buildId?: string,
 *   validate: (input: { projectId, projectPath, scaffoldId, buildExitCode }) => Promise<{ ok: boolean, reason?: string, entry?: string, baseDir?: string }>,
 *   setPreviewState: (args: { projectId: string, previewState: object }) => Promise<unknown>,
 *   log?: { info?: Function, warn?: Function, debug?: Function },
 *   startDevServer?: (projectId: string, projectDir: string, port: number, options?: object) => Promise<number>,
 *   allocatePort?: () => number | Promise<number>,
 *   getRunningPort?: (projectId: string) => number | null,
 * }} deps
 * @returns {Promise<{ shipped: boolean, mode?: 'static'|'dev-server', reason?: string, entry?: string, baseDir?: string, buildId?: string, port?: number }>}
 */
export async function shipScaffoldBaseline(deps) {
  const {
    projectId, projectDir, scaffoldId, buildId: providedBuildId, validate, setPreviewState, log,
    startDevServer, allocatePort, getRunningPort,
    // Injectable for tests (fake project dirs have no node_modules/.bin).
    checkDevServerBinary = devServerBinaryReady,
  } = deps;
  const buildId = providedBuildId || `${projectId}-scaffold-baseline`;

  // Prefer the canonical source manifest for executable preview commands.
  // The cloned project copy is useful metadata, but executing a command from
  // a project-writable file would make .codebase/scaffold-manifest.json a
  // backend command-injection target for older projects.
  const manifest = (scaffoldId ? await loadScaffoldManifest(scaffoldId) : null)
    || await loadProjectManifest(projectDir);

  // ── Dev-server scaffolds (manifest previewCommand) ────────────────
  // Boots the scaffold-declared dev command so the agent's writes hot-
  // reload through a live preview while it builds, instead of the user
  // waiting for a post-build static serve. This supports Vite, Next,
  // and monorepo layouts without framework heuristics.
  if (manifest?.previewCommand) {
    if (!startDevServer || !allocatePort) {
      return { shipped: false, reason: 'dev-server-deps-missing' };
    }

    // Reuse a server that's already running for this project (follow-up
    // build path). Restarting would kill HMR and force the iframe to
    // reload from scratch every turn.
    const existingPort = getRunningPort?.(projectId);
    if (existingPort) {
      try {
        await setPreviewState({
          projectId,
          previewState: {
            status: 'ready',
            entry: '',
            baseDir: '',
            proxyMode: true,
            proxyPort: existingPort,
            buildId,
            validatedAt: Date.now(),
          },
        });
      } catch (err) {
        log?.debug?.('Baseline previewState Convex sync (existing) failed', {
          projectId, error: err?.message,
        });
      }
      log?.info?.('Scaffold dev-server preview reused', {
        projectId,
        scaffoldId,
        port: existingPort,
        command: manifest.previewCommand,
      });
      return { shipped: true, mode: 'dev-server', port: existingPort, buildId };
    }

    // Don't spawn a dev server we know will exit 127. If the cloned scaffold's
    // node_modules is missing the dev binary, defer to the post-LLM build path
    // (which runs npm install) instead of shipping a dead preview port.
    const binCheck = checkDevServerBinary(projectDir, manifest);
    if (!binCheck.ready) {
      log?.warn?.('Skipping baseline dev-server: dev binary not installed; deferring to post-build', {
        projectId, scaffoldId, missing: binCheck.binary,
      });
      return { shipped: false, reason: 'dev-binary-missing', missing: binCheck.binary };
    }

    // Cold start. Allocate a port and spawn the dev server. startDevServer
    // (processManager.startServer) waits for HTTP-ready before resolving,
    // so we know the iframe will get a 200 the moment we write previewState.
    let port;
    try {
      port = await allocatePort();
      await startDevServer(projectId, projectDir, port, { manifest });
    } catch (err) {
      log?.warn?.('Dev server failed to start; deferring to post-LLM build', {
        projectId, scaffoldId, port, error: err?.message,
      });
      return { shipped: false, reason: 'dev-server-failed', error: err?.message };
    }

    try {
      await setPreviewState({
        projectId,
        previewState: {
          status: 'ready',
          entry: '',
          baseDir: '',
          proxyMode: true,
          proxyPort: port,
          buildId,
          validatedAt: Date.now(),
        },
      });
    } catch (err) {
      log?.debug?.('Baseline previewState Convex sync failed', {
        projectId, error: err?.message,
      });
    }

    log?.info?.('Scaffold dev-server preview shipped', {
      projectId,
      scaffoldId,
      port,
      command: manifest.previewCommand,
      cwd: manifest.previewCwd || '.',
    });
    return { shipped: true, mode: 'dev-server', port, buildId };
  }

  // ── Static scaffolds (vanilla) — served via lightweight static-serve ──
  const isManifestNoBuildStatic = manifest
    ? manifest.previewMode === 'static' && !manifest.buildCommand
    : false;
  const isKnownStatic = projectTypeOf(scaffoldId) === 'static';
  if (!scaffoldId || (!isKnownStatic && !isManifestNoBuildStatic)) {
    return { shipped: false, reason: 'scaffold-not-supported-baseline' };
  }

  if (!startDevServer || !allocatePort) {
    return { shipped: false, reason: 'static-serve-deps-missing' };
  }

  const existingPort = getRunningPort?.(projectId);
  if (existingPort) {
    try {
      await setPreviewState({
        projectId,
        previewState: {
          status: 'ready',
          entry: '',
          baseDir: '',
          proxyMode: true,
          proxyPort: existingPort,
          buildId,
          validatedAt: Date.now(),
        },
      });
    } catch (err) {
      log?.debug?.('Baseline previewState Convex sync (existing) failed', {
        projectId, error: err?.message,
      });
    }
    log?.info?.('Scaffold static-serve preview reused', { projectId, scaffoldId, port: existingPort });
    return { shipped: true, mode: 'static-serve', port: existingPort, buildId };
  }

  let port;
  try {
    port = await allocatePort();
    await startDevServer(projectId, projectDir, port, {
      staticServe: true,
      staticServeRoot: manifest?.buildOutput || '.',
    });
  } catch (err) {
    log?.warn?.('Static-serve failed to start; deferring to post-LLM build', {
      projectId, scaffoldId, port, error: err?.message,
    });
    return { shipped: false, reason: 'static-serve-failed', error: err?.message };
  }

  try {
    await setPreviewState({
      projectId,
      previewState: {
        status: 'ready',
        entry: '',
        baseDir: '',
        proxyMode: true,
        proxyPort: port,
        buildId,
        validatedAt: Date.now(),
      },
    });
  } catch (err) {
    log?.debug?.('Baseline previewState Convex sync failed', {
      projectId, error: err?.message,
    });
  }

  log?.info?.('Scaffold static-serve preview shipped', { projectId, scaffoldId, port });
  return { shipped: true, mode: 'static-serve', port, buildId };
}
