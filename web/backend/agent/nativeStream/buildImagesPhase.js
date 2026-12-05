import path from 'path';
import { promises as fs } from 'fs';
import { ensureBuildImageAssets } from '../build/buildImageAssets.js';
import { gitCommit } from '../buildHelpers.js';
import { runRepairBuild } from '../repair/checks.js';

const IMAGE_BUDGET_MS = 90_000;
const STAND_IN_COLOR = { r: 229, g: 231, b: 235 };
const RASTER_FORMATS = new Map([
  ['.png', 'png'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.webp', 'webp'], ['.gif', 'gif'], ['.avif', 'avif'],
]);

/**
 * Image generator backed by the agent's own generate_image tool, so the
 * post-build pass uses exactly the provider, sizes and path guards the
 * model's tool calls do. Tool handlers load only when an image is needed.
 */
export function toolImageGenerator({ session, projectId, projectDir, log }) {
  let handlers = null;
  return async ({ prompt, path, width, height }) => {
    if (!handlers) {
      const { createToolHandlers } = await import('../toolHandlers.js');
      handlers = createToolHandlers(projectDir, {
        sessionId: session.sessionId,
        projectId,
        scaffoldId: session.scaffoldId,
        session,
      });
    }
    const out = await handlers.generate_image({ prompt, path, width, height });
    if (typeof out === 'string' && out.startsWith('Generated image saved')) return true;
    log?.warn?.('build image generation failed', { path, result: String(out).slice(0, 200) });
    return false;
  };
}

/**
 * A generator that defers: it records the request the pass would have sent
 * to the provider and writes a neutral raster of the same size at the same
 * path, so the commit, bundle and browser QA see a resolving image now and
 * the real one can replace it in place after `done`. SVG targets are left to
 * the pass, which writes the neutral SVG itself.
 */
export function createStandInImageGenerator({ projectDir, log, encode = encodeStandIn }) {
  const requests = [];
  return {
    requests,
    generate: async (request) => {
      const format = RASTER_FORMATS.get(path.extname(request.path).toLowerCase());
      if (!format) return false;
      try {
        const full = path.join(projectDir, request.path);
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, await encode({ format, width: request.width, height: request.height }));
        requests.push({ ...request });
        return true;
      } catch (err) {
        log?.warn?.('build image stand-in failed', { path: request.path, error: err?.message });
        return false;
      }
    },
  };
}

async function encodeStandIn({ format, width, height }) {
  const { default: sharp } = await import('sharp');
  return sharp({
    create: {
      width: Math.max(16, Math.min(Number(width) || 1024, 2048)),
      height: Math.max(16, Math.min(Number(height) || 1024, 2048)),
      channels: 3,
      background: STAND_IN_COLOR,
    },
  }).toFormat(format).toBuffer();
}

/**
 * Make every image the build references exist and resolve before the bundle
 * and QA run, so dist/ and the preview include the result. Best-effort: a
 * failure here must never fail an otherwise good build.
 */
export async function runBuildImagesPhase({
  session,
  projectId,
  projectDir,
  sendAll,
  log,
  isFollowUp = false,
  generateImage = toolImageGenerator({ session, projectId, projectDir, log }),
}) {
  try {
    return await ensureBuildImageAssets({
      projectDir,
      scaffoldId: session.scaffoldId,
      generateImage,
      sendAll,
      log,
      context: session.originalPrompt || '',
      // First builds only: on a follow-up a placeholder may be deliberate.
      fillPlaceholders: !isFollowUp,
    });
  } catch (err) {
    log?.warn?.('build image pass failed', { sessionId: session.sessionId, error: err?.message });
    return null;
  }
}

async function fileExists(file) {
  return fs.access(file).then(() => true, () => false);
}

/** A tree served from dist/ only shows new public files after a rebuild. */
async function needsDistRebuild({ session, projectDir }) {
  if (session.devServerPort) return false;
  if (!await fileExists(path.join(projectDir, 'dist', 'index.html'))) return false;
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf-8'));
    return Boolean(pkg?.scripts?.build);
  } catch {
    return false;
  }
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`image generation timed out after ${ms}ms`)), ms); }),
  ]);
}

/**
 * After `done`: generate the images the pre-commit pass stood in for, each at
 * the path and size it recorded, inside the same 90s budget the inline pass
 * had. Successes overwrite their stand-in; a failure removes its stand-in so
 * the pass can point that reference at the neutral SVG as before. Anything
 * that changed is committed and the preview is told to reload.
 */
export async function runDeferredImagePass({
  session,
  projectId,
  projectDir,
  requests,
  sendAll,
  log,
  signal,
  generateImage = toolImageGenerator({ session, projectId, projectDir, log }),
  rebuild = runRepairBuild,
  commit = gitCommit,
  budgetMs = IMAGE_BUDGET_MS,
}) {
  if (!Array.isArray(requests) || requests.length === 0) return null;
  const step = (message) => sendAll('quality-pass', {
    projectId, phase: 'step', step: 'images', background: true, message,
  });
  step(`Generating ${requests.length} image${requests.length === 1 ? '' : 's'}…`);

  const generated = [];
  const failed = [];
  const deadline = Date.now() + budgetMs;
  for (const request of requests) {
    if (signal?.aborted) return { generated, failed, aborted: true };
    const remaining = deadline - Date.now();
    let ok = false;
    if (remaining > 0) {
      try {
        ok = await withTimeout(Promise.resolve(generateImage(request)), remaining);
      } catch (err) {
        log?.warn?.('deferred image generation failed', { path: request.path, error: err?.message });
      }
    }
    if (ok === true) generated.push(request.path);
    else failed.push(request.path);
  }
  if (signal?.aborted) return { generated, failed, aborted: true };

  // A stand-in nobody replaced is a grey box; drop it so the pass below
  // points the reference at the neutral SVG the way an inline failure did.
  for (const rel of failed) {
    await fs.rm(path.join(projectDir, rel), { force: true }).catch(() => {});
  }
  if (failed.length > 0) {
    await runBuildImagesPhase({
      session, projectId, projectDir, log, isFollowUp: true, generateImage: null,
      sendAll: (event, payload) => { if (event === 'progress') step(payload.message); },
    });
  }

  if (await needsDistRebuild({ session, projectDir })) {
    try {
      await rebuild(projectDir);
    } catch (err) {
      log?.warn?.('deferred image rebuild failed; preview keeps the stand-ins', {
        sessionId: session.sessionId, error: err?.message,
      });
      return { generated, failed, rebuilt: false };
    }
  }
  if (signal?.aborted) return { generated, failed, aborted: true };
  await commit(projectDir, 'build: generate images');
  sendAll('preview-reload', { projectId, reason: 'images', files: generated });
  log?.info?.('deferred-images', { sessionId: session.sessionId, generated: generated.length, failed: failed.length });
  return { generated, failed };
}
