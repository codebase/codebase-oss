/**
 * Dynamic Open Graph for shared preview links.
 *
 * When a build succeeds we capture a 1200x630 screenshot of the live preview
 * plus its <title>/description and cache them in the project dir
 * (.codebase/og.png + og.json). Because the cache lives on disk, social
 * crawlers (Discord, Twitter, Slack, …) get a rich unfurl even after the
 * project's `next dev` server has idle-stopped — the OG response never touches
 * the dev server.
 */
import path from 'path';
import { promises as fs } from 'fs';
import { createLogger } from '../lib/logger.js';
import { withPreviewPage } from '../lib/previewCapture.js';

const log = createLogger('OgPreview');

const OG_IMAGE_REL = path.join('.codebase', 'og.png');
const OG_META_REL = path.join('.codebase', 'og.json');

// Standard "summary_large_image" dimensions.
const OG_W = 1200;
const OG_H = 630;

// Social/link-unfurl crawlers. Matched case-insensitively against User-Agent.
const CRAWLER_RE = new RegExp(
  [
    'discordbot', 'twitterbot', 'slackbot', 'slack-imgproxy', 'facebookexternalhit',
    'facebot', 'linkedinbot', 'whatsapp', 'telegrambot', 'pinterest', 'redditbot',
    'googlebot', 'bingbot', 'applebot', 'vkshare', 'embedly', 'quora link preview',
    'skypeuripreview', 'nuzzel', 'iframely', 'opengraph', 'mastodon', 'snapchat',
  ].join('|'),
  'i',
);

export function isCrawler(userAgent) {
  return typeof userAgent === 'string' && CRAWLER_RE.test(userAgent);
}

export function ogImagePath(projectDir) {
  return path.join(projectDir, OG_IMAGE_REL);
}

/** Read cached OG title/description, or null if not generated yet. */
export async function readOgMeta(projectDir) {
  try {
    const raw = await fs.readFile(path.join(projectDir, OG_META_REL), 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** True if a cached OG image exists on disk. */
export async function hasOgImage(projectDir) {
  try {
    await fs.access(ogImagePath(projectDir));
    return true;
  } catch {
    return false;
  }
}

/**
 * Capture + cache the OG screenshot and metadata for a project. Best-effort —
 * any failure is swallowed (the OG route falls back to a default image).
 * Requires the project's preview server to be reachable.
 */
export async function generateOgPreview(projectId, projectDir) {
  if (!projectId || !projectDir) return { ok: false };
  const NOT_READY = /starting preview|preview unavailable|no-preview-command|preview is starting|building your|server failed/i;
  try {
    const result = await withPreviewPage(
      { projectId, width: OG_W, height: OG_H, deviceScaleFactor: 1, timeout: 12_000 },
      async (page, resp) => {
        // Don't cache anything unless the preview actually served the app. A
        // not-ready dev server / broken build returns the platform's 503
        // "Preview server unavailable…" shell or the 200 "Starting preview…"
        // placeholder — capturing either would cache a junk card.
        const status = resp?.status() || 0;
        if (status >= 400) return { notReady: true, status };
        await page.waitForTimeout(800); // settle fonts/animations

        const meta = await page.evaluate(() => {
          const desc = document.querySelector('meta[name="description"]')?.getAttribute('content')
            || document.querySelector('meta[property="og:description"]')?.getAttribute('content')
            || '';
          const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
          const body = (document.body?.innerText || '').slice(0, 300);
          return { title: (ogTitle || document.title || '').trim(), description: desc.trim(), body };
        }).catch(() => ({ title: '', description: '', body: '' }));

        if (NOT_READY.test(meta.title) || NOT_READY.test(meta.body)) return { notReady: true, meta };
        const png = await page.screenshot({ type: 'png', fullPage: false });
        return { png, meta };
      },
    );

    if (result.notReady || !result.png) {
      log.info('OG capture skipped — preview not ready', { projectId, status: result.status });
      return { ok: false, notReady: true };
    }

    const { png, meta } = result;
    await fs.mkdir(path.dirname(ogImagePath(projectDir)), { recursive: true });
    await fs.writeFile(ogImagePath(projectDir), png);
    await fs.writeFile(
      path.join(projectDir, OG_META_REL),
      JSON.stringify({ title: meta.title, description: meta.description, capturedAt: Date.now() }),
    );
    log.info('OG preview cached', { projectId, title: meta.title?.slice(0, 60) });

    // Promote the model's real app title (e.g. "Alex Chen — Portfolio") to the
    // project's display name — a far better "My Builds" label than the prompt
    // slug. Guarded by a one-time appTitle marker so a later user rename isn't
    // clobbered on re-capture. Best-effort; the slug name stays on any failure.
    if (meta.title) {
      try {
        const { readMetadata, writeMetadata } = await import('../lib/metadata.js');
        const existing = (await readMetadata(projectDir)) || {};
        if (!existing.appTitle) {
          const { convexMutation } = await import('../lib/convexClient.js');
          const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
          if (mod?.api?.projects?.update) {
            // Tokenless backend admin-key call: supply the owner (from the
            // project's local metadata) so Convex's ownership check on
            // projects.update passes.
            const args = { projectId, name: meta.title };
            if (existing.userId) args.userId = existing.userId;
            await convexMutation(mod.internal.projects.update, args);
          }
          await writeMetadata(projectDir, { ...existing, appTitle: meta.title });
        }
      } catch { /* non-fatal — slug name stays */ }
    }

    return { ok: true, title: meta.title, description: meta.description };
  } catch (err) {
    log.warn('OG preview capture failed', { projectId, error: err?.message });
    return { ok: false };
  }
}

function escapeHtml(s) {
  return String(s || '').replace(/[<>&"']/g, (c) => (
    { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** Derive a human title from a project's slug/displayName when no cache exists. */
export function titleFromProject(project) {
  const raw = project?.metadata?.appName
    || project?.displayName
    || project?.fullName
    || project?.name
    || 'My app';
  // Strip a trailing -<hash> and title-case the slug.
  return String(raw)
    .replace(/-[0-9a-f]{6,}$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim() || 'My app';
}

/**
 * The OG/Twitter HTML shell served to crawlers. Standalone — never proxies to
 * the dev server, so it works regardless of preview uptime. Humans who somehow
 * land here get a tiny "open" link.
 */
export function ogShellHtml({ title, description, imageUrl, canonicalUrl }) {
  const t = escapeHtml(title || 'Built with Codebase');
  const d = escapeHtml(description || 'An app built with Codebase — describe it, watch it build, own the code.');
  const img = escapeHtml(imageUrl);
  const url = escapeHtml(canonicalUrl);
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8">
<title>${t}</title>
<meta name="description" content="${d}">
<meta property="og:type" content="website">
<meta property="og:title" content="${t}">
<meta property="og:description" content="${d}">
<meta property="og:image" content="${img}">
<meta property="og:url" content="${url}">
<meta property="og:site_name" content="Codebase">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${t}">
<meta name="twitter:description" content="${d}">
<meta name="twitter:image" content="${img}">
</head><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#0a0a0f;color:#e7e9f0;text-align:center;padding:48px 24px;">
<h1 style="font-size:20px;">${t}</h1>
<p><a href="${url}" style="color:#60a5fa;">Open this app →</a></p>
</body></html>`;
}
