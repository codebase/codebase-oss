/**
 * CDN Publish Service (Q-20)
 *
 * Uploads a project's built output to the publish bucket for production
 * hosting. Uses the same S3-compatible client as storage.js but targets
 * a separate bucket intended for public CDN reads (Backblaze B2 +
 * Cloudflare proxy).
 *
 * Key format: sites/{projectId}/{deployId}/{filePath}
 *
 * Each deploy gets its own prefix so:
 *   - cache invalidation = new deployId (old TTLs expire naturally)
 *   - rollback = point the domain at the previous deployId prefix
 *   - cleanup = delete old prefixes after retention window
 *
 * Env vars:
 *   CDN_S3_ENDPOINT    — B2 S3-compatible endpoint (or same as S3_ENDPOINT)
 *   CDN_S3_ACCESS_KEY  — falls back to S3_ACCESS_KEY
 *   CDN_S3_SECRET_KEY  — falls back to S3_SECRET_KEY
 *   CDN_S3_BUCKET      — publish bucket name (default: "codebase-sites")
 *   CDN_S3_REGION      — defaults to "us-west-004" (B2)
 *   CDN_PUBLIC_URL     — public base URL for the bucket (Cloudflare CDN origin)
 */
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { createLogger } from '../lib/logger.js';
import { env } from '../lib/env.js';
import { analyticsCollectEndpoint, injectPublishedAnalytics } from './publishedAnalyticsSnippet.js';
import { redactSecrets } from './workspaceSanitize.js';

const log = createLogger('CdnPublish');

// Static sites run browser modules directly from src/. The selected publish
// root already separates compiled output from unbuilt project source.
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.codebase']);
const SENSITIVE_FILE_NAMES = new Set(['.env', '.env.local', '.env.production', '.env.development', '.npmrc']);
const PRIVATE_PROJECT_FILES = new Set(['AGENTS.md', 'CONTEXT.md', 'CONVERSATION.md', 'RULES.md', 'plan.md']);
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB per file
const SECRET_SCAN_MAX_FILE_SIZE = 2 * 1024 * 1024; // text artifacts only
const DEFAULT_SIGNED_URL_TTL_SECONDS = 5 * 60;
const MIN_SIGNED_URL_TTL_SECONDS = 60;
const MAX_SIGNED_URL_TTL_SECONDS = 15 * 60;
const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
const ALLOWED_MEDIA_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export const CDN_RESOURCE_SPACES = Object.freeze({
  assets: Object.freeze({
    prefix: 'assets',
    visibility: 'public',
    auth: 'public-read',
    indexable: true,
    retentionDays: 365,
    cachePolicy: 'immutable',
    owner: 'web-platform',
    description: 'Versioned web assets, theme assets, and public static bundles.',
  }),
  sites: Object.freeze({
    prefix: 'sites',
    visibility: 'public',
    auth: 'public-read',
    indexable: true,
    retentionDays: 365,
    unreferencedRetentionDays: 30,
    cachePolicy: 'html-short-assets-immutable',
    owner: 'hosting-platform',
    description: 'Immutable published app deploys and SPA fallbacks.',
  }),
  previews: Object.freeze({
    prefix: 'previews',
    visibility: 'private',
    auth: 'signed-url',
    indexable: false,
    retentionDays: 14,
    cachePolicy: 'private-short',
    owner: 'workspace-platform',
    description: 'User-owned build previews and QA snapshots.',
  }),
  media: Object.freeze({
    prefix: 'media',
    visibility: 'private',
    auth: 'owner',
    indexable: false,
    retentionDays: 90,
    cachePolicy: 'private-short',
    owner: 'workspace-platform',
    description: 'User-uploaded project media before publish.',
  }),
  og: Object.freeze({
    prefix: 'og',
    visibility: 'public',
    auth: 'public-read',
    indexable: true,
    retentionDays: 365,
    cachePolicy: 'immutable',
    owner: 'marketing-platform',
    description: 'Generated Open Graph and social preview images.',
  }),
  downloads: Object.freeze({
    prefix: 'downloads',
    visibility: 'public',
    auth: 'public-read-or-signed-url',
    indexable: true,
    retentionDays: 365,
    cachePolicy: 'immutable',
    owner: 'release-platform',
    description: 'Desktop, mobile, CLI, and release-channel downloads.',
  }),
  registry: Object.freeze({
    prefix: 'registry',
    visibility: 'private',
    auth: 'ops',
    indexable: false,
    retentionDays: 180,
    cachePolicy: 'private-short',
    owner: 'platform-infra',
    description: 'Package, container, template, and scaffold registry blobs.',
  }),
  logs: Object.freeze({
    prefix: 'logs',
    visibility: 'private',
    auth: 'ops',
    indexable: false,
    retentionDays: 30,
    cachePolicy: 'private-short',
    owner: 'platform-infra',
    description: 'Build, deploy, and CDN operation log exports.',
  }),
  backups: Object.freeze({
    prefix: 'backups',
    visibility: 'private',
    auth: 'ops',
    indexable: false,
    retentionDays: 30,
    cachePolicy: 'private-short',
    owner: 'platform-infra',
    description: 'Encrypted backup manifests and restore-drill artifacts.',
  }),
  exports: Object.freeze({
    prefix: 'exports',
    visibility: 'private',
    auth: 'signed-url',
    indexable: false,
    retentionDays: 7,
    cachePolicy: 'private-short',
    owner: 'support-platform',
    description: 'Temporary user downloads and support export bundles.',
  }),
});

const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.json': 'application/json',
  '.jsonl': 'application/x-ndjson',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.br': 'application/octet-stream',
  '.dmg': 'application/octet-stream',
  '.sh': 'text/x-shellscript',
  '.ps1': 'text/plain',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.map': 'application/json',
};

function getCdnConfig() {
  return {
    endpoint: env.CDN_S3_ENDPOINT || env.S3_ENDPOINT,
    accessKey: env.CDN_S3_ACCESS_KEY || env.S3_ACCESS_KEY,
    secretKey: env.CDN_S3_SECRET_KEY || env.S3_SECRET_KEY,
    bucket: env.CDN_S3_BUCKET || 'codebase-sites',
    region: env.CDN_S3_REGION || env.S3_REGION || 'us-west-004',
    publicUrl: env.CDN_PUBLIC_URL || null,
  };
}

let _client = null;
function getClient() {
  if (_client) return _client;
  const cfg = getCdnConfig();
  if (!cfg.endpoint || !cfg.accessKey || !cfg.secretKey) {
    throw new Error('CDN publish not configured — set CDN_S3_ENDPOINT or S3_ENDPOINT');
  }
  _client = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
    forcePathStyle: true,
  });
  return _client;
}

/**
 * Check if CDN publishing is configured.
 */
export function isCdnConfigured() {
  const cfg = getCdnConfig();
  return !!(cfg.endpoint && cfg.accessKey && cfg.secretKey);
}

export function getCdnResourceSpace(space) {
  const config = CDN_RESOURCE_SPACES[space];
  if (!config) throw new Error(`Unknown CDN resource space: ${space}`);
  return config;
}

function sanitizePathSegment(value, label) {
  const segment = String(value || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!segment) throw new Error(`${label} is required`);
  return segment;
}

export function buildCdnPrefix(space, projectId, artifactId) {
  const resourceSpace = getCdnResourceSpace(space);
  const safeProjectId = sanitizePathSegment(projectId, 'projectId');
  const safeArtifactId = sanitizePathSegment(artifactId, space === 'previews' ? 'buildId' : 'deployId');
  return `${resourceSpace.prefix}/${safeProjectId}/${safeArtifactId}`;
}

function resourceSpaceEntryForKey(key) {
  const normalized = String(key || '').replace(/^\/+/, '');
  return Object.entries(CDN_RESOURCE_SPACES).find(([, space]) => (
    normalized === space.prefix || normalized.startsWith(`${space.prefix}/`)
  )) || null;
}

function normalizeCdnObjectKey(key) {
  const normalized = String(key || '').trim().replace(/^\/+/, '');
  if (!normalized) throw new Error('CDN object key is required');
  if (normalized.split('/').some((segment) => segment === '..')) {
    throw new Error('CDN object key cannot contain path traversal segments');
  }
  return normalized;
}

function normalizeSignedUrlTtl(expiresIn) {
  const ttl = Number.isFinite(Number(expiresIn)) ? Math.floor(Number(expiresIn)) : DEFAULT_SIGNED_URL_TTL_SECONDS;
  return Math.min(MAX_SIGNED_URL_TTL_SECONDS, Math.max(MIN_SIGNED_URL_TTL_SECONDS, ttl));
}

function sanitizeFileName(name) {
  const base = path.basename(String(name || 'media')).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return base || 'media';
}

function sniffImageMime(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 6).toString('ascii') === 'GIF87a' || bytes.subarray(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (bytes.subarray(4, 12).toString('ascii') === 'ftypavif' || bytes.subarray(4, 12).toString('ascii') === 'ftypavis') return 'image/avif';
  return null;
}

function assertMediaUpload({ body, contentType }) {
  if (!Buffer.isBuffer(body)) throw new Error('media upload body must be a Buffer');
  if (body.length === 0) throw new Error('media upload cannot be empty');
  if (body.length > MAX_MEDIA_BYTES) throw new Error('media upload exceeds 10MB limit');
  const normalizedType = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_MEDIA_TYPES.has(normalizedType)) throw new Error(`unsupported media content type: ${normalizedType || 'unknown'}`);
  const sniffedType = sniffImageMime(body);
  if (sniffedType !== normalizedType) throw new Error(`media content type mismatch: declared ${normalizedType}, detected ${sniffedType || 'unknown'}`);
  return normalizedType;
}

function escapeXml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clampText(value, maxLength) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
}

export async function createSignedCdnUrl(key, { expiresIn = DEFAULT_SIGNED_URL_TTL_SECONDS, allowedSpaces = null } = {}) {
  const objectKey = normalizeCdnObjectKey(key);
  const entry = resourceSpaceEntryForKey(objectKey);
  if (!entry) throw new Error(`Unknown CDN resource space for key: ${objectKey}`);

  const [spaceName, space] = entry;
  if (allowedSpaces && !allowedSpaces.includes(spaceName)) {
    throw new Error(`CDN resource space is not allowed for signing: ${spaceName}`);
  }
  if (space.visibility !== 'private') {
    throw new Error(`Refusing to sign public CDN resource space: ${spaceName}`);
  }

  const cfg = getCdnConfig();
  const s3 = getClient();
  const ttl = normalizeSignedUrlTtl(expiresIn);
  const command = new GetObjectCommand({
    Bucket: cfg.bucket,
    Key: objectKey,
  });
  const url = await getSignedUrl(s3, command, { expiresIn: ttl });
  return {
    url,
    key: objectKey,
    expiresIn: ttl,
    resourceSpace: spaceName,
    visibility: space.visibility,
  };
}

/**
 * Read a public published-site object for the isolated site-serving origin.
 * Callers cannot use this helper to read private CDN resource spaces.
 */
export async function readPublishedSiteObject(key) {
  const objectKey = normalizeCdnObjectKey(key);
  const entry = resourceSpaceEntryForKey(objectKey);
  if (!entry || entry[0] !== 'sites') {
    throw new Error('Published site reads are restricted to the sites resource space');
  }

  const cfg = getCdnConfig();
  const result = await getClient().send(new GetObjectCommand({
    Bucket: cfg.bucket,
    Key: objectKey,
  }));
  const bytes = result.Body?.transformToByteArray
    ? Buffer.from(await result.Body.transformToByteArray())
    : Buffer.alloc(0);

  return {
    body: bytes,
    contentType: result.ContentType || MIME_TYPES[path.extname(objectKey).toLowerCase()] || 'application/octet-stream',
    cacheControl: result.CacheControl || cacheControlFor('sites', path.extname(objectKey).toLowerCase()),
    etag: result.ETag || null,
    lastModified: result.LastModified || null,
  };
}

export async function publishMediaToCdn({ userId, body, filename = 'media', contentType, category = 'uploads' }) {
  const normalizedType = assertMediaUpload({ body, contentType });
  const cfg = getCdnConfig();
  const s3 = getClient();
  const space = getCdnResourceSpace('media');
  const safeUserId = sanitizePathSegment(userId, 'userId');
  const safeCategory = sanitizePathSegment(category, 'category');
  const safeName = sanitizeFileName(filename);
  const key = `${space.prefix}/${safeUserId}/${safeCategory}/${Date.now()}-${randomUUID()}-${safeName}`;

  await s3.send(new PutObjectCommand({
    Bucket: cfg.bucket,
    Key: key,
    Body: body,
    ContentType: normalizedType,
    CacheControl: cacheControlFor('media', path.extname(safeName).toLowerCase()),
    Metadata: {
      ...metadataFor('media'),
      ...responseHeaderMetadataFor('media'),
      'codebase-owner-user-id': safeUserId,
      'codebase-original-filename': safeName,
      'codebase-media-scan': 'mime-sniffed',
    },
  }));

  return {
    key,
    resourceSpace: 'media',
    visibility: space.visibility,
    auth: space.auth,
    indexable: space.indexable,
    retentionDays: space.retentionDays,
    contentType: normalizedType,
    size: body.length,
  };
}

export async function publishOgImageToCdn({ projectId, title, description = '', variant = 'card', versionId = 'latest' }) {
  const cfg = getCdnConfig();
  const s3 = getClient();
  const space = getCdnResourceSpace('og');
  const safeProjectId = sanitizePathSegment(projectId, 'projectId');
  const safeVariant = sanitizePathSegment(variant, 'variant');
  const safeVersionId = sanitizePathSegment(versionId, 'versionId');
  const displayTitle = escapeXml(clampText(title || projectId, 72));
  const displayDescription = escapeXml(clampText(description || 'Built with Codebase', 128));
  const svg = `
<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
  <rect width="1200" height="630" fill="#0f172a"/>
  <rect x="64" y="64" width="1072" height="502" rx="32" fill="#111827" stroke="#38bdf8" stroke-width="3"/>
  <text x="104" y="154" font-family="Inter, Arial, sans-serif" font-size="30" fill="#38bdf8" font-weight="700">Codebase Design</text>
  <text x="104" y="292" font-family="Inter, Arial, sans-serif" font-size="70" fill="#f8fafc" font-weight="800">${displayTitle}</text>
  <text x="104" y="390" font-family="Inter, Arial, sans-serif" font-size="34" fill="#cbd5e1">${displayDescription}</text>
  <text x="104" y="504" font-family="Inter, Arial, sans-serif" font-size="26" fill="#94a3b8">codebase.design</text>
</svg>`;
  const { default: sharp } = await import('sharp');
  const body = await sharp(Buffer.from(svg)).png().toBuffer();
  const key = `${space.prefix}/${safeProjectId}/${safeVariant}-${safeVersionId}.png`;

  await s3.send(new PutObjectCommand({
    Bucket: cfg.bucket,
    Key: key,
    Body: body,
    ContentType: 'image/png',
    CacheControl: cacheControlFor('og', '.png'),
    Metadata: {
      ...metadataFor('og'),
      ...responseHeaderMetadataFor('og'),
      'codebase-og-project-id': safeProjectId,
      'codebase-og-variant': safeVariant,
      'codebase-og-version-id': safeVersionId,
    },
  }));

  return {
    key,
    resourceSpace: 'og',
    visibility: space.visibility,
    auth: space.auth,
    indexable: space.indexable,
    retentionDays: space.retentionDays,
    contentType: 'image/png',
    size: body.length,
    publicUrl: cfg.publicUrl ? `${cfg.publicUrl.replace(/\/$/, '')}/${key}` : null,
  };
}

function getResourceSpaceForKey(key) {
  const normalized = String(key || '').replace(/^\/+/, '');
  return Object.values(CDN_RESOURCE_SPACES).find((space) => (
    normalized === space.prefix || normalized.startsWith(`${space.prefix}/`)
  )) || null;
}

function normalizeRetainedPrefix(prefix) {
  return String(prefix || '').trim().replace(/^\/+|\/+$/g, '');
}

function isUnderRetainedPrefix(key, retainedPrefixes) {
  const normalizedKey = String(key || '').replace(/^\/+/, '');
  return retainedPrefixes.some((prefix) => (
    normalizedKey === prefix || normalizedKey.startsWith(`${prefix}/`)
  ));
}

function objectLastModifiedMs(object) {
  const value = object.LastModified ?? object.lastModified;
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function planCdnRetentionDeletes({ objects = [], now = new Date(), referencedPrefixes = [] } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const retainedPrefixes = referencedPrefixes.map(normalizeRetainedPrefix).filter(Boolean);
  const keys = [];
  const retained = [];
  const summary = {};

  for (const object of objects) {
    const key = object.Key ?? object.key;
    if (!key) continue;
    const space = getResourceSpaceForKey(key);
    if (!space) {
      retained.push({ key, reason: 'unknown-resource-space' });
      continue;
    }

    const lastModifiedMs = objectLastModifiedMs(object);
    if (!lastModifiedMs) {
      retained.push({ key, reason: 'missing-last-modified', resourceSpace: space.prefix });
      continue;
    }

    const retentionDays = space.prefix === 'sites'
      ? space.unreferencedRetentionDays
      : space.retentionDays;
    const cutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
    const expired = lastModifiedMs < cutoffMs;

    if (space.prefix === 'sites' && isUnderRetainedPrefix(key, retainedPrefixes)) {
      retained.push({ key, reason: 'referenced-deploy', resourceSpace: space.prefix });
      continue;
    }

    if (!expired) {
      retained.push({ key, reason: 'within-retention-window', resourceSpace: space.prefix });
      continue;
    }

    keys.push(key);
    summary[space.prefix] = (summary[space.prefix] || 0) + 1;
  }

  return { keys, retained, summary };
}

function cacheControlFor(space, ext) {
  const resourceSpace = getCdnResourceSpace(space);
  if (resourceSpace.visibility !== 'public') return 'private, max-age=300, no-cache';
  return ext === '.html'
    ? 'public, max-age=60, stale-while-revalidate=300'
    : 'public, max-age=31536000, immutable';
}

function metadataFor(space) {
  const resourceSpace = getCdnResourceSpace(space);
  return {
    'codebase-resource-space': resourceSpace.prefix,
    'codebase-visibility': resourceSpace.visibility,
    'codebase-auth': resourceSpace.auth,
    'codebase-indexable': String(resourceSpace.indexable),
    ...(resourceSpace.indexable ? {} : { 'x-robots-tag': 'noindex, nofollow, noarchive' }),
  };
}

function responseHeadersFor(space) {
  const resourceSpace = getCdnResourceSpace(space);
  const headers = {
    'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': resourceSpace.visibility === 'public' ? 'cross-origin' : 'same-origin',
  };
  if (resourceSpace.visibility === 'public') {
    headers['access-control-allow-origin'] = '*';
  }
  if (!resourceSpace.indexable) {
    headers['x-robots-tag'] = 'noindex, nofollow, noarchive';
  }
  return headers;
}

function responseHeaderMetadataFor(space) {
  return Object.fromEntries(
    Object.entries(responseHeadersFor(space)).map(([key, value]) => [
      `codebase-response-header-${key}`,
      value,
    ]),
  );
}

/**
 * Publish a project's built output to the CDN bucket.
 *
 * @param {string} projectDir — absolute path to the project
 * @param {string} projectId
 * @param {string} deployId — unique per deploy (e.g. `${projectId}-${Date.now()}`)
 * @returns {{ prefix: string, fileCount: number, totalBytes: number, publicUrl: string | null }}
 */
export async function publishToCdn(projectDir, projectId, deployId, options = {}) {
  return publishArtifactToCdn({
    projectDir,
    projectId,
    artifactId: deployId,
    resourceSpace: 'sites',
    socialMetadata: options.socialMetadata,
    extraFiles: options.extraFiles,
    exactRoot: Boolean(options.exactRoot),
  });
}

/**
 * Write one generated file into an already published site (same prefix the
 * domain points at) without re-uploading the build: the Farcaster manifest is
 * re-published this way when the owner signs or clears its account
 * association. Only the `sites` space is writable here.
 */
export async function putPublishedSiteFile({ cdnPrefix, relativePath, content, contentType }) {
  const prefix = String(cdnPrefix || '').replace(/\/+$/, '');
  if (!prefix.startsWith('sites/')) throw new Error('Published site writes are restricted to the sites resource space');
  const rel = String(relativePath || '').replace(/^\/+/, '');
  if (!rel || rel.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')) {
    throw new Error('Invalid published site path');
  }
  const ext = path.extname(rel).toLowerCase();
  const key = `${prefix}/${rel}`;
  await getClient().send(new PutObjectCommand({
    Bucket: getCdnConfig().bucket,
    Key: key,
    Body: content,
    ContentType: contentType || MIME_TYPES[ext] || 'application/octet-stream',
    CacheControl: cacheControlFor('sites', ext),
    Metadata: {
      ...metadataFor('sites'),
      ...responseHeaderMetadataFor('sites'),
    },
  }));
  return { key };
}

/**
 * Publish a private build preview or QA snapshot to the CDN bucket.
 *
 * @param {string} projectDir — absolute path to the project
 * @param {string} projectId
 * @param {string} buildId
 * @returns {{ prefix: string, fileCount: number, totalBytes: number, publicUrl: string | null, visibility: string, indexable: boolean }}
 */
export async function publishPreviewToCdn(projectDir, projectId, buildId) {
  return publishArtifactToCdn({
    projectDir,
    projectId,
    artifactId: buildId,
    resourceSpace: 'previews',
  });
}

/**
 * @param {Array<{ relativePath: string, content: Buffer, contentType?: string }>} [extraFiles]
 *   Platform-generated files published next to the build (the Farcaster
 *   manifest, rendered mini-app images). They replace a build file at the
 *   same path, so a generated manifest always wins over a hand-written one.
 */
async function publishArtifactToCdn({ projectDir, projectId, artifactId, resourceSpace, socialMetadata, extraFiles = [], exactRoot = false }) {
  const s3 = getClient();
  const cfg = getCdnConfig();
  const space = getCdnResourceSpace(resourceSpace);
  const prefix = buildCdnPrefix(resourceSpace, projectId, artifactId);

  // exactRoot: the publish gate already staged the site root (a fresh build's
  // output or the static allowlist), so a nested dist/ or build/ inside it is
  // site content, not a candidate root.
  const uploadRoot = exactRoot ? await resolveExactPublishRoot(projectDir) : await resolvePublishRoot(projectDir);

  const files = await collectFiles(uploadRoot);
  await assertNoSecretArtifacts(files);
  const extras = extraFiles.map((file) => ({
    relativePath: String(file.relativePath).replace(/^\/+/, ''),
    content: Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content),
    contentType: file.contentType || null,
  }));
  const replaced = new Set(extras.map((file) => file.relativePath));
  const uploads = [...files.filter((file) => !replaced.has(file.relativePath)), ...extras];
  let totalBytes = 0;
  let fileCount = 0;
  const manifestEntries = [];

  for (const { relativePath, absolutePath, content: inline, contentType: inlineType } of uploads) {
    let content = inline ?? await fs.readFile(absolutePath);
    if (content.length > MAX_FILE_SIZE) {
      log.warn('Skipping oversized file', { file: relativePath, size: content.length });
      continue;
    }

    const ext = path.extname(relativePath).toLowerCase();
    if (resourceSpace === 'sites' && ext === '.html') {
      const withMetadata = injectPublishedSocialMetadata(content.toString('utf-8'), socialMetadata);
      content = Buffer.from(injectPublishedAnalytics(withMetadata, {
        projectId,
        endpoint: analyticsCollectEndpoint({ absolute: true }),
      }));
    }
    const contentType = inlineType || MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl = cacheControlFor(resourceSpace, ext);
    const key = `${prefix}/${relativePath}`;

    await s3.send(new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: key,
      Body: content,
      ContentType: contentType,
      CacheControl: cacheControl,
      Metadata: {
        ...metadataFor(resourceSpace),
        ...responseHeaderMetadataFor(resourceSpace),
      },
    }));

    manifestEntries.push({
      path: relativePath,
      sha256: createHash('sha256').update(content).digest('hex'),
      bytes: content.length,
      contentType,
      cacheControl,
    });
    totalBytes += content.length;
    fileCount += 1;
  }

  // Per-deploy asset manifest — one object recording exactly what this
  // deploy shipped (hashes, sizes, types, cache policy, origin bucket) so
  // purge/rollback and audit read a single source instead of re-listing
  // the bucket. Hashes cover the uploaded bytes (post analytics injection).
  const manifest = {
    manifestVersion: 1,
    deployId: artifactId,
    projectId,
    resourceSpace,
    bucket: cfg.bucket,
    prefix,
    visibility: space.visibility,
    retentionDays: space.retentionDays,
    generatedAt: new Date().toISOString(),
    fileCount,
    totalBytes,
    files: manifestEntries,
  };
  await s3.send(new PutObjectCommand({
    Bucket: cfg.bucket,
    Key: `${prefix}/.cdn-manifest.json`,
    Body: JSON.stringify(manifest, null, 2),
    ContentType: 'application/json',
    CacheControl: 'no-store',
    Metadata: metadataFor(resourceSpace),
  }));

  const publicUrl = cfg.publicUrl && space.visibility === 'public'
    ? `${cfg.publicUrl.replace(/\/$/, '')}/${prefix}/index.html`
    : null;

  log.info('Published to CDN', {
    projectId,
    artifactId,
    resourceSpace,
    prefix,
    fileCount,
    totalBytes,
    publicUrl,
  });

  return {
    prefix,
    fileCount,
    totalBytes,
    publicUrl,
    manifestKey: `${prefix}/.cdn-manifest.json`,
    visibility: space.visibility,
    indexable: space.indexable,
    retentionDays: space.retentionDays,
  };
}

function escapeHtmlAttribute(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function injectPublishedSocialMetadata(html, metadata = {}) {
  if (!html || !metadata || !/<\/head\s*>/i.test(html)) return html;
  const tags = [];
  const title = escapeHtmlAttribute(metadata.title);
  const description = escapeHtmlAttribute(metadata.description);
  const imageUrl = escapeHtmlAttribute(metadata.imageUrl);
  const canonicalUrl = escapeHtmlAttribute(metadata.url);

  if (title && !/<meta\s+[^>]*property=["']og:title["']/i.test(html)) {
    tags.push(`<meta property="og:title" content="${title}">`);
  }
  if (description && !/<meta\s+[^>]*property=["']og:description["']/i.test(html)) {
    tags.push(`<meta property="og:description" content="${description}">`);
  }
  if (imageUrl && !/<meta\s+[^>]*property=["']og:image["']/i.test(html)) {
    tags.push(`<meta property="og:image" content="${imageUrl}">`);
  }
  if (canonicalUrl && !/<meta\s+[^>]*property=["']og:url["']/i.test(html)) {
    tags.push(`<meta property="og:url" content="${canonicalUrl}">`);
  }
  if (imageUrl && !/<meta\s+[^>]*name=["']twitter:card["']/i.test(html)) {
    tags.push('<meta name="twitter:card" content="summary_large_image">');
  }
  if (canonicalUrl && !/<link\s+[^>]*rel=["']canonical["']/i.test(html)) {
    tags.push(`<link rel="canonical" href="${canonicalUrl}">`);
  }
  if (tags.length === 0) return html;
  return html.replace(/<\/head\s*>/i, `${tags.join('')}\n</head>`);
}

/**
 * The directory to publish. A generated project controls its own tree, so a
 * build root (or its index.html) that is a symlink could point the upload at
 * host files; each candidate must be a real directory holding a real file,
 * resolving inside the project.
 */
async function resolvePublishRoot(projectDir) {
  const projectReal = await fs.realpath(projectDir);
  for (const relative of ['dist', 'out', 'build', '.']) {
    const candidate = path.join(projectDir, relative);
    const dirStat = await fs.lstat(candidate).catch(() => null);
    if (!dirStat?.isDirectory()) continue;
    const indexStat = await fs.lstat(path.join(candidate, 'index.html')).catch(() => null);
    if (!indexStat?.isFile()) continue;
    const real = await fs.realpath(candidate).catch(() => null);
    if (!real || (real !== projectReal && !real.startsWith(`${projectReal}${path.sep}`))) continue;
    return candidate;
  }
  const err = new Error('No publishable static build found. Run the build and make sure it produces dist/, out/, build/, or index.html.');
  err.code = 'NO_PUBLISHABLE_OUTPUT';
  throw err;
}

async function resolveExactPublishRoot(rootDir) {
  const dirStat = await fs.lstat(rootDir).catch(() => null);
  const indexStat = dirStat?.isDirectory() ? await fs.lstat(path.join(rootDir, 'index.html')).catch(() => null) : null;
  if (!indexStat?.isFile()) {
    const err = new Error('No publishable static build found: the publish output has no index.html.');
    err.code = 'NO_PUBLISHABLE_OUTPUT';
    throw err;
  }
  return rootDir;
}

/**
 * Delete a deploy prefix from the CDN bucket (cleanup / rollback).
 */
export async function deleteDeployFromCdn(prefix) {
  const s3 = getClient();
  const cfg = getCdnConfig();
  const keys = [];
  let continuationToken;

  do {
    const resp = await s3.send(new ListObjectsV2Command({
      Bucket: cfg.bucket,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    }));
    for (const obj of (resp.Contents || [])) {
      keys.push(obj.Key);
    }
    continuationToken = resp.NextContinuationToken;
  } while (continuationToken);

  if (keys.length === 0) return;

  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    await s3.send(new DeleteObjectsCommand({
      Bucket: cfg.bucket,
      Delete: { Objects: batch.map(k => ({ Key: k })) },
    }));
  }

  log.info('Deleted CDN deploy', { prefix, count: keys.length });
}

export async function pruneCdnRetention({ now = new Date(), referencedPrefixes = [], dryRun = false } = {}) {
  const s3 = getClient();
  const cfg = getCdnConfig();
  const objects = [];

  for (const space of Object.values(CDN_RESOURCE_SPACES)) {
    if (!space.retentionDays && !space.unreferencedRetentionDays) continue;
    let continuationToken;
    do {
      const resp = await s3.send(new ListObjectsV2Command({
        Bucket: cfg.bucket,
        Prefix: `${space.prefix}/`,
        ContinuationToken: continuationToken,
      }));
      objects.push(...(resp.Contents || []));
      continuationToken = resp.NextContinuationToken;
    } while (continuationToken);
  }

  const plan = planCdnRetentionDeletes({ objects, now, referencedPrefixes });
  if (dryRun || plan.keys.length === 0) {
    return { ...plan, deletedCount: 0, dryRun };
  }

  for (let i = 0; i < plan.keys.length; i += 1000) {
    const batch = plan.keys.slice(i, i + 1000);
    await s3.send(new DeleteObjectsCommand({
      Bucket: cfg.bucket,
      Delete: { Objects: batch.map(k => ({ Key: k })) },
    }));
  }

  log.info('Pruned CDN retention objects', {
    count: plan.keys.length,
    summary: plan.summary,
  });
  return { ...plan, deletedCount: plan.keys.length, dryRun };
}

/**
 * Whether a published deploy's files are still in the bucket (rollback only
 * re-points at an artifact that exists). Restricted to the sites space.
 */
export async function publishedArtifactExists(prefix) {
  const normalized = String(prefix || '').replace(/\/+$/, '');
  if (!/^sites\/[^/]+\/[^/]+$/.test(normalized)) {
    throw new Error('Artifact checks are restricted to sites/<projectId>/<deployId> prefixes');
  }
  const resp = await getClient().send(new ListObjectsV2Command({
    Bucket: getCdnConfig().bucket,
    Prefix: `${normalized}/index.html`,
    MaxKeys: 1,
  }));
  return Number(resp.KeyCount ?? resp.Contents?.length ?? 0) > 0;
}

/**
 * Per-project deploy retention, run after each publish. Lists only
 * `sites/<projectId>/` and deletes whole deploy prefixes outside
 * `keepPrefixes` (the live deploy plus the recent ones rollback may use).
 * A prefix written within `minAgeMs` is left alone: it may be a concurrent
 * publish that has not recorded itself yet.
 *
 * pruneCdnRetention is the bucket-wide age sweep and needs every project's
 * referenced prefixes; calling it per publish would delete other projects'
 * live sites, so this is the scoped counterpart.
 */
export async function pruneProjectSiteDeploys({ projectId, keepPrefixes, now = new Date(), minAgeMs = 60 * 60 * 1000 }) {
  const keep = new Set((keepPrefixes || []).map(normalizeRetainedPrefix).filter(Boolean));
  if (keep.size === 0) throw new Error('pruneProjectSiteDeploys needs at least one prefix to keep');
  const projectPrefix = `${CDN_RESOURCE_SPACES.sites.prefix}/${sanitizePathSegment(projectId, 'projectId')}/`;
  const s3 = getClient();
  const cfg = getCdnConfig();
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();

  const groups = new Map();
  let continuationToken;
  do {
    const resp = await s3.send(new ListObjectsV2Command({
      Bucket: cfg.bucket,
      Prefix: projectPrefix,
      ContinuationToken: continuationToken,
    }));
    for (const object of resp.Contents || []) {
      const rest = String(object.Key || '').slice(projectPrefix.length);
      const deployId = rest.split('/')[0];
      if (!deployId || !rest.includes('/')) continue;
      const prefix = `${projectPrefix}${deployId}`;
      const group = groups.get(prefix) || { keys: [], newestMs: 0 };
      group.keys.push(object.Key);
      group.newestMs = Math.max(group.newestMs, objectLastModifiedMs(object) ?? nowMs);
      groups.set(prefix, group);
    }
    continuationToken = resp.NextContinuationToken;
  } while (continuationToken);

  const deletedPrefixes = [];
  const keys = [];
  for (const [prefix, group] of groups) {
    if (keep.has(prefix) || nowMs - group.newestMs < minAgeMs) continue;
    deletedPrefixes.push(prefix);
    keys.push(...group.keys);
  }
  for (let i = 0; i < keys.length; i += 1000) {
    await s3.send(new DeleteObjectsCommand({
      Bucket: cfg.bucket,
      Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) },
    }));
  }
  if (deletedPrefixes.length) log.info('Pruned old project deploys', { projectId, deletedPrefixes });
  return { deletedPrefixes, deletedCount: keys.length };
}

// ─── Helpers ────────────────────────────────────────────────────────

async function collectFiles(dir, base = '') {
  const results = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (PRIVATE_PROJECT_FILES.has(entry.name)) continue;
    if (SENSITIVE_FILE_NAMES.has(entry.name) || entry.name.startsWith('.env.')) continue;
    if (entry.name.startsWith('.') && SKIP_DIRS.has(entry.name)) continue;
    if (SKIP_DIRS.has(entry.name)) continue;

    const abs = path.join(dir, entry.name);
    const rel = base ? `${base}/${entry.name}` : entry.name;

    if (entry.isDirectory()) {
      results.push(...(await collectFiles(abs, rel)));
    } else if (entry.isFile()) {
      results.push({ relativePath: rel, absolutePath: abs });
    }
  }
  return results;
}

function lineOf(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

async function assertNoSecretArtifacts(files) {
  const findings = [];
  for (const { relativePath, absolutePath } of files) {
    let content;
    try {
      const stat = await fs.stat(absolutePath);
      if (stat.size > SECRET_SCAN_MAX_FILE_SIZE) continue;
      const bytes = await fs.readFile(absolutePath);
      if (bytes.includes(0)) continue;
      content = bytes.toString('utf-8');
    } catch {
      continue;
    }

    const result = redactSecrets(content);
    if (!result.redacted) continue;
    for (const type of result.types) {
      const marker = result.text.indexOf(`[REDACTED_${type.toUpperCase()}`);
      findings.push({
        severity: 'critical',
        rule: `hardcoded-secret:${type}`,
        file: relativePath,
        line: lineOf(result.text, marker >= 0 ? marker : 0),
        message: `Hardcoded ${type.replace(/_/g, ' ')} detected in build artifact.`,
      });
    }
  }
  if (findings.length > 0) {
    const err = new Error(`CDN publish blocked: ${findings.length} generated artifact secret${findings.length === 1 ? '' : 's'} detected.`);
    err.code = 'cdn_secret_findings';
    err.findings = findings;
    throw err;
  }
}
