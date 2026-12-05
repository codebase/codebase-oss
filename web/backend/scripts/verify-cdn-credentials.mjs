#!/usr/bin/env node
/**
 * Verify the CDN publish credentials end to end.
 *
 * Checks, in order (each skipped with a clear notice when unconfigured):
 *   1. S3 storage (B2 / Garage / MinIO): bucket reachable, then a
 *      put -> get -> delete round-trip under healthchecks/.
 *   2. Cloudflare API token: GET /user/tokens/verify (read-only) and that
 *      CLOUDFLARE_ZONE_ID resolves to CLOUDFLARE_ZONE_DOMAIN.
 *   3. --publish-roundtrip: drives the real publishToCdn() with a synthetic
 *      production-like artifact, fetches every uploaded object + manifest
 *      back from the bucket, then deletes the deploy prefix.
 *
 * Usage (run from web/backend, env loaded however you load it — dotenvx,
 * direnv, or plain exports):
 *   node scripts/verify-cdn-credentials.mjs [--create-bucket] [--publish-roundtrip]
 *
 * Exits 0 only if every configured subsystem passes. Never prints secrets.
 */
import {
  S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand,
  HeadBucketCommand, CreateBucketCommand, ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const args = new Set(process.argv.slice(2));
const env = process.env;
const results = [];
let failed = false;

function ok(name, detail = '') { results.push(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`); }
function bad(name, detail) { results.push(`  ✗ ${name} — ${detail}`); failed = true; }
function skip(name, detail) { results.push(`  - ${name} — skipped: ${detail}`); }

const s3cfg = {
  endpoint: env.CDN_S3_ENDPOINT || env.S3_ENDPOINT,
  accessKey: env.CDN_S3_ACCESS_KEY || env.S3_ACCESS_KEY,
  secretKey: env.CDN_S3_SECRET_KEY || env.S3_SECRET_KEY,
  bucket: env.CDN_S3_BUCKET || 'codebase-sites',
  region: env.CDN_S3_REGION || env.S3_REGION || 'us-west-004',
};

async function checkS3() {
  if (!s3cfg.endpoint || !s3cfg.accessKey || !s3cfg.secretKey) {
    skip('S3 storage', 'CDN_S3_ENDPOINT / CDN_S3_ACCESS_KEY / CDN_S3_SECRET_KEY not set');
    return null;
  }
  const client = new S3Client({
    endpoint: s3cfg.endpoint,
    region: s3cfg.region,
    credentials: { accessKeyId: s3cfg.accessKey, secretAccessKey: s3cfg.secretKey },
    forcePathStyle: true,
  });
  try {
    await client.send(new HeadBucketCommand({ Bucket: s3cfg.bucket }));
    ok('bucket reachable', `${s3cfg.bucket} @ ${s3cfg.endpoint}`);
  } catch (err) {
    if (args.has('--create-bucket')) {
      await client.send(new CreateBucketCommand({ Bucket: s3cfg.bucket }));
      ok('bucket created', s3cfg.bucket);
    } else {
      bad('bucket reachable', `${err.name || err.message} (use --create-bucket for Garage/MinIO)`);
      return null;
    }
  }
  const key = `healthchecks/verify-${Date.now()}.txt`;
  const payload = `cdn-credential-verify ${new Date().toISOString()}`;
  try {
    await client.send(new PutObjectCommand({ Bucket: s3cfg.bucket, Key: key, Body: payload, ContentType: 'text/plain' }));
    const got = await client.send(new GetObjectCommand({ Bucket: s3cfg.bucket, Key: key }));
    const body = await got.Body.transformToString();
    if (body !== payload) throw new Error('readback mismatch');
    await client.send(new DeleteObjectCommand({ Bucket: s3cfg.bucket, Key: key }));
    ok('put/get/delete round-trip', key);
  } catch (err) {
    bad('put/get/delete round-trip', err.message);
  }
  return client;
}

async function checkCloudflare() {
  const token = env.CLOUDFLARE_API_TOKEN;
  const zoneId = env.CLOUDFLARE_ZONE_ID;
  if (!token) { skip('Cloudflare token', 'CLOUDFLARE_API_TOKEN not set'); return; }
  const cf = (p) => fetch(`https://api.cloudflare.com/client/v4${p}`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
  }).then((r) => r.json());
  const verify = await cf('/user/tokens/verify').catch((e) => ({ success: false, errors: [{ message: e.message }] }));
  if (verify.success && verify.result?.status === 'active') ok('token active', `id ${verify.result.id}`);
  else { bad('token active', JSON.stringify(verify.errors || verify)); return; }
  if (!zoneId) { skip('zone lookup', 'CLOUDFLARE_ZONE_ID not set'); return; }
  const zone = await cf(`/zones/${zoneId}`);
  if (!zone.success) { bad('zone lookup', JSON.stringify(zone.errors)); return; }
  const name = zone.result?.name;
  const expected = env.CLOUDFLARE_ZONE_DOMAIN || 'codebase.app';
  if (name === expected) ok('zone matches CLOUDFLARE_ZONE_DOMAIN', name);
  else bad('zone matches CLOUDFLARE_ZONE_DOMAIN', `zone is ${name}, env expects ${expected}`);
  // Prove the DNS edit scope without writing: list one record.
  const recs = await cf(`/zones/${zoneId}/dns_records?per_page=1`);
  if (recs.success) ok('DNS read scope', `${recs.result_info?.total_count ?? '?'} records in zone`);
  else bad('DNS read scope', JSON.stringify(recs.errors));
}

async function publishRoundtrip(client) {
  if (!args.has('--publish-roundtrip')) return;
  if (!client) { skip('publishToCdn round-trip', 'S3 not configured'); return; }
  const { publishToCdn, deleteDeployFromCdn } = await import('../services/cdnPublishService.js');
  const projectDir = await mkdtemp(path.join(tmpdir(), 'cdn-verify-'));
  const dist = path.join(projectDir, 'dist');
  await mkdir(path.join(dist, 'assets'), { recursive: true });
  await writeFile(path.join(dist, 'index.html'),
    `<!doctype html><html><head><title>verify</title><link rel="stylesheet" href="/assets/app-3f9c.css"></head><body><script src="/assets/app-3f9c.js"></script></body></html>`);
  await writeFile(path.join(dist, 'assets', 'app-3f9c.js'), 'console.log("cdn verify artifact");\n');
  await writeFile(path.join(dist, 'assets', 'app-3f9c.css'), 'body{margin:0}\n');
  const projectId = 'cdn-verify';
  const deployId = `verify-${Date.now()}`;
  try {
    const res = await publishToCdn(projectDir, projectId, deployId);
    ok('publishToCdn', `${res.fileCount} files, ${res.totalBytes} bytes -> ${res.prefix}`);
    const listed = await client.send(new ListObjectsV2Command({ Bucket: s3cfg.bucket, Prefix: res.prefix }));
    const keys = (listed.Contents || []).map((o) => o.Key);
    const wantManifest = keys.some((k) => k.endsWith('.cdn-manifest.json'));
    if (keys.length >= 4 && wantManifest) ok('objects + manifest present', `${keys.length} objects under prefix`);
    else bad('objects + manifest present', `found ${keys.length} objects, manifest=${wantManifest}`);
    const idx = await client.send(new GetObjectCommand({ Bucket: s3cfg.bucket, Key: `${res.prefix}/index.html` }));
    const html = await idx.Body.transformToString();
    if (html.includes('<!doctype html') && (idx.CacheControl || '').includes('max-age=60')) {
      ok('index readback + HTML cache policy', idx.CacheControl);
    } else bad('index readback + HTML cache policy', `cache-control: ${idx.CacheControl}`);
    const asset = await client.send(new GetObjectCommand({ Bucket: s3cfg.bucket, Key: `${res.prefix}/assets/app-3f9c.js` }));
    if ((asset.CacheControl || '').includes('immutable')) ok('asset immutable cache policy', asset.CacheControl);
    else bad('asset immutable cache policy', `cache-control: ${asset.CacheControl}`);
    await deleteDeployFromCdn(res.prefix);
    const after = await client.send(new ListObjectsV2Command({ Bucket: s3cfg.bucket, Prefix: res.prefix }));
    if ((after.KeyCount ?? (after.Contents || []).length) === 0) ok('deleteDeployFromCdn cleanup', 'prefix empty after delete');
    else bad('deleteDeployFromCdn cleanup', `${after.KeyCount} objects remain`);
  } catch (err) {
    bad('publishToCdn round-trip', err.message);
  } finally {
    await rm(projectDir, { recursive: true, force: true });
  }
}

const client = await checkS3();
await checkCloudflare();
await publishRoundtrip(client);

console.log('\nCDN credential verification:');
for (const line of results) console.log(line);
console.log(failed ? '\nRESULT: FAIL' : '\nRESULT: PASS');
process.exit(failed ? 1 : 0);
