/**
 * Deploy Service — Vercel + Netlify adapters (Q-8).
 *
 * Each wrapper loads the user's encrypted access token via Convex,
 * decrypts it at the provider-API boundary, uploads the build output,
 * and records the resulting deploymentId in Convex so the polling
 * endpoint can update status as the provider builds.
 *
 * Reference:
 *   .settings/features/feature-one-click-deploy.md
 *   docs/plans/2026-04-15-one-click-deploy-v1.md (Tasks 7–9)
 */
import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'node:crypto';
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { decrypt } from '../lib/tokenCrypto.js';
import { detectFramework, providerPresets } from './frameworkDetector.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('DeployService');

// ─── Convex helpers (dodge tsc static resolution into convex/) ─────

async function loadConvexApis() {
  const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  if (!mod?.api?.deploy || !mod?.internal?.deploy) {
    throw new Error('Convex deploy API not available');
  }
  return { api: mod.api, internal: mod.internal };
}

async function getConnection(userId, provider) {
  const { internal } = await loadConvexApis();
  const row = await convexQuery(internal.deploy.getConnection, { userId, provider });
  if (!row) {
    const err = new Error(`${provider} not connected`);
    err.code = 'NOT_CONNECTED';
    throw err;
  }
  return {
    accessToken: decrypt(row.accessToken),
    teamId: row.teamId,
    expiresAt: row.expiresAt,
  };
}

async function recordDeployment({ projectId, userId, provider, deployId, providerSiteId }) {
  const { internal } = await loadConvexApis();
  return convexMutation(internal.deploy.recordDeployment, {
    projectId, userId, provider, deployId, providerSiteId,
  });
}

async function latestSiteId({ projectId, provider }) {
  const { internal } = await loadConvexApis();
  try {
    return await convexQuery(internal.deploy.latestSiteId, { projectId, provider });
  } catch {
    return null;
  }
}

export async function updateDeploymentStatus({ deployId, status, url, error }) {
  const { internal } = await loadConvexApis();
  const payload = { deployId, status };
  if (url !== undefined) payload.url = url;
  if (error !== undefined) payload.error = error;
  return convexMutation(internal.deploy.updateDeploymentStatus, payload);
}

function requiredTarget(message) {
  const err = new Error(message);
  err.code = 'PROVIDER_TARGET_REQUIRED';
  return err;
}

function normalizeGithubRepository(repository) {
  const value = String(repository || '').trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) {
    throw requiredTarget('GitHub Pages deploy requires target.repository in owner/repo form');
  }
  return value;
}

async function providerJson(provider, res, max = 300) {
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  if (!res.ok) {
    const detail = parsed?.message || text || res.statusText;
    throw new Error(`${provider} request failed (${res.status}): ${String(detail).slice(0, max)}`);
  }
  return parsed;
}

// ─── File enumeration ──────────────────────────────────────────────

async function walk(dir, base = dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...await walk(full, base));
    } else if (entry.isFile()) {
      out.push({ absPath: full, relPath: path.relative(base, full) });
    }
  }
  return out;
}

// ─── Vercel adapter ────────────────────────────────────────────────

/**
 * Deploy a built project to Vercel using the file-based v13 API.
 * Each file is uploaded with its sha1 digest; the final POST references
 * them by digest so re-deploys of unchanged files are free.
 */
export async function deployToVercel({ userId, projectId, projectDir, name }) {
  const { accessToken, teamId } = await getConnection(userId, 'vercel');
  const outputDir = await resolveOutputDir(projectDir);
  const detection = await detectFramework(projectDir);
  const presets = providerPresets(detection.framework);

  const files = await walk(outputDir);
  if (files.length === 0) {
    const err = new Error('No files in build output to deploy');
    err.code = 'NO_OUTPUT';
    throw err;
  }

  const teamQuery = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';

  // 1. Upload each file, recording sha + size.
  const manifest = [];
  for (const file of files) {
    const body = await fs.readFile(file.absPath);
    const sha = createHash('sha1').update(body).digest('hex');
    const uploadRes = await fetch(`https://api.vercel.com/v2/files${teamQuery}`, {
        signal: AbortSignal.timeout(60_000),
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/octet-stream',
        'x-vercel-digest': sha,
      },
      body,
    });
    if (!uploadRes.ok && uploadRes.status !== 200) {
      const text = await uploadRes.text();
      throw new Error(`Vercel file upload failed (${uploadRes.status}): ${text.slice(0, 200)}`);
    }
    manifest.push({ file: file.relPath, sha, size: body.length });
  }

  // 2. Create the deployment referencing the uploaded files.
  const deployRes = await fetch(`https://api.vercel.com/v13/deployments${teamQuery}`, {
        signal: AbortSignal.timeout(60_000),
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: name || projectId,
      files: manifest,
      projectSettings: presets.vercel ? { framework: presets.vercel } : {},
      target: 'production',
    }),
  });

  if (!deployRes.ok) {
    const text = await deployRes.text();
    throw new Error(`Vercel deployment failed (${deployRes.status}): ${text.slice(0, 300)}`);
  }

  const deployment = await deployRes.json();
  await recordDeployment({
    projectId, userId, provider: 'vercel', deployId: deployment.id,
  });

  log.info('Vercel deployment queued', { projectId, deployId: deployment.id });
  return {
    provider: 'vercel',
    deployId: deployment.id,
    url: deployment.url ? `https://${deployment.url}` : null,
    status: deployment.readyState?.toLowerCase() || 'pending',
  };
}

/**
 * Poll Vercel for the current status of a deployment. Returns the shape
 * the route handler surfaces to the frontend + writes to Convex.
 */
export async function pollVercel({ userId, deployId }) {
  const { accessToken, teamId } = await getConnection(userId, 'vercel');
  const teamQuery = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
  const res = await fetch(
    `https://api.vercel.com/v13/deployments/${encodeURIComponent(deployId)}${teamQuery}`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(60_000) },
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Vercel poll failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  const state = String(data.readyState || data.state || '').toLowerCase();
  const mapped = state === 'ready' ? 'ready'
    : state === 'error' || state === 'canceled' ? 'error'
    : state === 'initializing' || state === 'queued' ? 'pending'
    : 'building';
  return {
    status: mapped,
    url: data.url ? `https://${data.url}` : null,
    error: data.errorMessage || null,
  };
}

// ─── Netlify adapter ───────────────────────────────────────────────

/**
 * Deploy a built project to Netlify. Reuses the site id from the most
 * recent prior deploy when available so the URL stays stable across
 * redeploys; falls back to creating a new site on the first deploy.
 */
export async function deployToNetlify({ userId, projectId, projectDir, name }) {
  const { accessToken } = await getConnection(userId, 'netlify');
  const outputDir = await resolveOutputDir(projectDir);

  const priorSiteId = await latestSiteId({ projectId, provider: 'netlify' });
  let site = null;
  if (priorSiteId) {
    const existingRes = await fetch(
      `https://api.netlify.com/api/v1/sites/${encodeURIComponent(priorSiteId)}`,
      { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(60_000) },
    );
    if (existingRes.ok) {
      site = await existingRes.json();
    } else if (existingRes.status !== 404) {
      const text = await existingRes.text();
      throw new Error(`Netlify site lookup failed (${existingRes.status}): ${text.slice(0, 200)}`);
    }
    // 404 → site was deleted on the provider side; fall through to create.
  }
  if (!site) {
    const siteRes = await fetch('https://api.netlify.com/api/v1/sites', {
        signal: AbortSignal.timeout(60_000),
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: name || projectId }),
    });
    if (!siteRes.ok) {
      const text = await siteRes.text();
      throw new Error(`Netlify site create failed (${siteRes.status}): ${text.slice(0, 300)}`);
    }
    site = await siteRes.json();
  }

  // Build the file digest manifest Netlify expects.
  const files = await walk(outputDir);
  if (files.length === 0) {
    const err = new Error('No files in build output to deploy');
    err.code = 'NO_OUTPUT';
    throw err;
  }

  const digestMap = {};
  const bodies = new Map();
  for (const file of files) {
    const body = await fs.readFile(file.absPath);
    const sha = createHash('sha1').update(body).digest('hex');
    // Netlify expects paths starting with /.
    const normalized = '/' + file.relPath.split(path.sep).join('/');
    digestMap[normalized] = sha;
    bodies.set(sha, body);
  }

  const deployRes = await fetch(`https://api.netlify.com/api/v1/sites/${site.id}/deploys`, {
        signal: AbortSignal.timeout(60_000),
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ files: digestMap }),
  });
  if (!deployRes.ok) {
    const text = await deployRes.text();
    throw new Error(`Netlify deploy create failed (${deployRes.status}): ${text.slice(0, 300)}`);
  }
  const deploy = await deployRes.json();

  // Upload the files Netlify asked for (only new/changed ones).
  for (const sha of deploy.required || []) {
    const body = bodies.get(sha);
    if (!body) continue;
    const upRes = await fetch(
      `https://api.netlify.com/api/v1/deploys/${deploy.id}/files/${sha}`,
      {
        signal: AbortSignal.timeout(60_000),
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/octet-stream',
        },
        body,
      },
    );
    if (!upRes.ok) {
      const text = await upRes.text();
      throw new Error(`Netlify file upload failed (${upRes.status}): ${text.slice(0, 200)}`);
    }
  }

  await recordDeployment({
    projectId, userId, provider: 'netlify', deployId: deploy.id, providerSiteId: site.id,
  });

  log.info('Netlify deployment queued', { projectId, deployId: deploy.id });
  return {
    provider: 'netlify',
    deployId: deploy.id,
    url: deploy.deploy_ssl_url || deploy.ssl_url || site.ssl_url || null,
    status: 'pending',
  };
}

export async function pollNetlify({ userId, deployId }) {
  const { accessToken } = await getConnection(userId, 'netlify');
  const res = await fetch(
    `https://api.netlify.com/api/v1/deploys/${encodeURIComponent(deployId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(60_000) },
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Netlify poll failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  const state = String(data.state || '').toLowerCase();
  const mapped = state === 'ready' || state === 'current' ? 'ready'
    : state === 'error' ? 'error'
    : state === 'building' || state === 'processing' ? 'building'
    : 'pending';
  return {
    status: mapped,
    url: data.deploy_ssl_url || data.ssl_url || null,
    error: data.error_message || null,
  };
}

// ─── DigitalOcean App Platform adapter ─────────────────────────────

export async function deployToDigitalOcean({ userId, projectId, target }) {
  const { accessToken } = await getConnection(userId, 'digitalocean');
  const appId = String(target?.appId || target?.app_id || '').trim();
  if (!appId) {
    throw requiredTarget('DigitalOcean deploy requires target.appId for an existing App Platform app');
  }

  const res = await fetch(
    `https://api.digitalocean.com/v2/apps/${encodeURIComponent(appId)}/deployments`,
    {
      signal: AbortSignal.timeout(60_000),
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ force_build: true }),
    },
  );
  const data = await providerJson('DigitalOcean deployment', res);
  const deployment = data?.deployment || data;
  if (!deployment?.id) {
    throw new Error('DigitalOcean deployment response missing deployment id');
  }
  const deployId = `${appId}:${deployment.id}`;
  await recordDeployment({
    projectId, userId, provider: 'digitalocean', deployId, providerSiteId: appId,
  });

  log.info('DigitalOcean deployment queued', { projectId, deployId });
  return {
    provider: 'digitalocean',
    deployId,
    url: deployment.live_url || deployment.url || null,
    status: mapDigitalOceanStatus(deployment.phase),
  };
}

export async function pollDigitalOcean({ userId, deployId }) {
  const { accessToken } = await getConnection(userId, 'digitalocean');
  const [appId, deploymentId] = String(deployId || '').split(':');
  if (!appId || !deploymentId) {
    throw requiredTarget('DigitalOcean deployId must be appId:deploymentId');
  }
  const res = await fetch(
    `https://api.digitalocean.com/v2/apps/${encodeURIComponent(appId)}/deployments/${encodeURIComponent(deploymentId)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(60_000),
    },
  );
  const data = await providerJson('DigitalOcean deployment poll', res);
  const deployment = data?.deployment || data;
  return {
    status: mapDigitalOceanStatus(deployment?.phase),
    url: deployment?.live_url || deployment?.url || null,
    error: deployment?.cause || null,
  };
}

function mapDigitalOceanStatus(phase) {
  const value = String(phase || '').toUpperCase();
  if (value === 'ACTIVE') return 'ready';
  if (value === 'ERROR' || value === 'CANCELED' || value === 'SUPERSEDED') return 'error';
  if (value === 'BUILDING' || value === 'DEPLOYING') return 'building';
  return 'pending';
}

// ─── GitHub Pages adapter ──────────────────────────────────────────

export async function deployToGithubPages({ userId, projectId, projectDir, target, name }) {
  const { accessToken } = await getConnection(userId, 'github-pages');
  const outputDir = await resolveOutputDir(projectDir);
  const repository = normalizeGithubRepository(target?.repository || target?.repo);
  const branch = String(target?.branch || 'gh-pages').trim();
  const sourcePath = String(target?.path || '/').trim() || '/';
  if (!/^[A-Za-z0-9_./-]+$/.test(branch)) {
    throw requiredTarget('GitHub Pages deploy target.branch contains unsupported characters');
  }

  const repo = await githubJson(accessToken, `/repos/${repository}`);
  const baseSha = await ensureGithubBranch(accessToken, repository, branch, repo.default_branch);
  const files = await walk(outputDir);
  if (files.length === 0) {
    const err = new Error('No files in build output to deploy');
    err.code = 'NO_OUTPUT';
    throw err;
  }

  const tree = [];
  for (const file of files) {
    const body = await fs.readFile(file.absPath);
    const blob = await githubJson(accessToken, `/repos/${repository}/git/blobs`, {
      method: 'POST',
      body: { content: body.toString('base64'), encoding: 'base64' },
    });
    tree.push({
      path: file.relPath.split(path.sep).join('/'),
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }
  const createdTree = await githubJson(accessToken, `/repos/${repository}/git/trees`, {
    method: 'POST',
    body: { base_tree: baseSha, tree },
  });
  const commit = await githubJson(accessToken, `/repos/${repository}/git/commits`, {
    method: 'POST',
    body: {
      message: name || `Deploy ${projectId} to GitHub Pages`,
      tree: createdTree.sha,
      parents: [baseSha],
    },
  });
  await githubJson(accessToken, `/repos/${repository}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    body: { sha: commit.sha, force: true },
  });
  const pages = await ensureGithubPages(accessToken, repository, branch, sourcePath);

  await recordDeployment({
    projectId, userId, provider: 'github-pages', deployId: commit.sha, providerSiteId: repository,
  });

  log.info('GitHub Pages deployment committed', { projectId, deployId: commit.sha, repository });
  return {
    provider: 'github-pages',
    deployId: commit.sha,
    url: pages.html_url || `https://${repository.split('/')[0]}.github.io/${repository.split('/')[1]}/`,
    status: 'building',
  };
}

export async function pollGithubPages({ userId, deployId }) {
  const { accessToken } = await getConnection(userId, 'github-pages');
  const { internal } = await loadConvexApis();
  const row = await convexQuery(internal.deploy.getDeploymentByDeployId, { deployId });
  const repository = row?.providerSiteId;
  if (!repository) {
    throw requiredTarget('GitHub Pages deployment is missing repository metadata');
  }
  const pages = await githubJson(accessToken, `/repos/${normalizeGithubRepository(repository)}/pages`);
  const status = String(pages.status || '').toLowerCase();
  return {
    status: status === 'built' ? 'ready' : status === 'errored' ? 'error' : 'building',
    url: pages.html_url || null,
    error: status === 'errored' ? 'GitHub Pages reported an errored build' : null,
  };
}

async function githubJson(accessToken, pathname, opts = {}) {
  const res = await fetch(`https://api.github.com${pathname}`, {
    signal: AbortSignal.timeout(60_000),
    method: opts.method || 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return providerJson('GitHub Pages', res);
}

async function ensureGithubBranch(accessToken, repository, branch, defaultBranch) {
  const refPath = `/repos/${repository}/git/ref/heads/${encodeURIComponent(branch)}`;
  const existing = await fetch(`https://api.github.com${refPath}`, {
    signal: AbortSignal.timeout(60_000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (existing.ok) {
    const ref = await existing.json();
    return ref.object.sha;
  }
  if (existing.status !== 404) {
    await providerJson('GitHub Pages branch lookup', existing);
  }
  const base = await githubJson(accessToken, `/repos/${repository}/git/ref/heads/${encodeURIComponent(defaultBranch || 'main')}`);
  await githubJson(accessToken, `/repos/${repository}/git/refs`, {
    method: 'POST',
    body: { ref: `refs/heads/${branch}`, sha: base.object.sha },
  });
  return base.object.sha;
}

async function ensureGithubPages(accessToken, repository, branch, sourcePath) {
  const body = { source: { branch, path: sourcePath } };
  const update = await fetch(`https://api.github.com/repos/${repository}/pages`, {
    signal: AbortSignal.timeout(60_000),
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (update.ok) return update.json();
  if (update.status !== 404) return providerJson('GitHub Pages enable', update);
  return githubJson(accessToken, `/repos/${repository}/pages`, { method: 'POST', body });
}

// ─── Output-dir resolution ─────────────────────────────────────────

async function resolveOutputDir(projectDir) {
  const detection = await detectFramework(projectDir);
  const candidate = detection.outputDir
    ? path.join(projectDir, detection.outputDir)
    : path.join(projectDir, 'dist');
  try {
    const stat = await fs.stat(candidate);
    if (stat.isDirectory()) return candidate;
  } catch { /* fall through */ }
  // Last-resort: try a few common directories.
  for (const dir of ['dist', 'build', 'out', 'public']) {
    try {
      const p = path.join(projectDir, dir);
      const stat = await fs.stat(p);
      if (stat.isDirectory()) return p;
    } catch { /* continue */ }
  }
  const err = new Error('No build output directory found — run the build first');
  err.code = 'NO_OUTPUT';
  throw err;
}
