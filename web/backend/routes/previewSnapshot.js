/**
 * GET /api/preview/:projectId/snapshot
 *
 * One-click screenshot of a project's live preview. Used by the workspace
 * preview pane's "Copy snapshot" buttons. Returns image/png bytes that
 * the frontend writes to the clipboard via the Clipboard API. Server-side
 * Playwright keeps it pixel-perfect across Mac/Windows/Linux without
 * shipping a 50KB html2canvas dep to every client.
 *
 * SECURITY — owner-only. Capture navigates the LOOPBACK preview, which the
 * preview access gate treats as internal and serves for any project, so an
 * open snapshot endpoint was a read of every private project. Callers must be
 * the project's owner (signed-in owner, or the anon project's creating
 * browser), and each capture is bounded in size and per-caller rate.
 *
 * Query params:
 *   mode=visible|full   (default 'visible')   — viewport vs fullPage
 *   w=<number>          (default 1280)        — viewport width in px
 *   h=<number>          (default 800)         — viewport height in px
 *   dpr=<number>        (default 2)           — deviceScaleFactor
 *   wait=<ms>           (default 600)         — extra settle time after load
 *
 * Response:
 *   200 image/png with the captured screenshot
 *   400 if params are out of bounds
 *   404 if the project has no live preview URL
 *   504 if the page never settled
 */
import { Router } from 'express';
import { createLogger } from '../lib/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { withPreviewPage } from '../lib/previewCapture.js';
import { allowAnonProjectOwner } from '../middleware/projectOwnerAccess.js';

const router = Router();
const log = createLogger('PreviewSnapshot');

// Bounded so a hostile client can't request a 16K x 16K screenshot and
// burn server memory. Most real device sizes are well under 2K.
const MAX_DIMENSION = 2048;
const MAX_DPR = 2;
const MAX_FULL_PAGE_HEIGHT = 8192;
const MAX_WAIT_MS = 5000;

// Each call launches a Chromium; keep every tier tight.
const snapshotLimiter = rateLimit({
  family: 'preview-snapshot',
  limits: {
    anon:    { capacity: 5,  refillPerSec: 5 / 60 },
    free:    { capacity: 10, refillPerSec: 10 / 60 },
    starter: { capacity: 20, refillPerSec: 20 / 60 },
    builder: { capacity: 30, refillPerSec: 30 / 60 },
    pro:     { capacity: 30, refillPerSec: 30 / 60 },
  },
});

function clamp(n, min, max, fallback) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

router.get(
  '/api/preview/:projectId/snapshot',
  (req, res, next) => (/^[A-Za-z0-9_-]{1,64}$/.test(req.params.projectId || '')
    ? next()
    : res.status(400).json({ error: 'invalid projectId' })),
  snapshotLimiter,
  allowAnonProjectOwner,
  async (req, res) => {
    const { projectId } = req.params;

    const mode = req.query.mode === 'full' ? 'full' : 'visible';
    const width = clamp(req.query.w, 240, MAX_DIMENSION, 1280);
    const height = clamp(req.query.h, 240, MAX_DIMENSION, 800);
    const dpr = clamp(req.query.dpr, 1, MAX_DPR, 2);
    const wait = clamp(req.query.wait, 0, MAX_WAIT_MS, 600);

    try {
      // 8s navigation budget — this is a synchronous request, the user is
      // staring at a "Capturing…" spinner. Anything longer feels broken.
      const png = await withPreviewPage(
        { projectId, width, height, deviceScaleFactor: dpr, timeout: 8000 },
        async (page) => {
          if (wait > 0) await page.waitForTimeout(wait);
          if (mode !== 'full') return page.screenshot({ type: 'png', fullPage: false, omitBackground: false });
          const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
          const clipHeight = Math.max(1, Math.min(Number(pageHeight) || height, MAX_FULL_PAGE_HEIGHT));
          return page.screenshot({
            type: 'png', fullPage: true, omitBackground: false,
            clip: { x: 0, y: 0, width, height: clipHeight },
          });
        },
      );

      res.setHeader('Content-Type', 'image/png');
      // 60s edge cache, but the URL is parameterized by mode/w/h so users
      // toggling viewport don't get stale shots.
      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.status(200).end(png);
    } catch (err) {
      log.warn('Snapshot capture failed', {
        projectId, mode, width, height,
        error: err instanceof Error ? err.message : String(err),
      });
      if (err?.code === 'CAPTURE_BUSY') {
        res.setHeader('Retry-After', '5');
        return res.status(503).json({ error: 'snapshot busy' });
      }
      const isTimeout = /timeout|navigation/i.test(err?.message || '');
      return res.status(isTimeout ? 504 : 500).json({
        error: 'snapshot failed',
        detail: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
      });
    }
  },
);

export default router;
