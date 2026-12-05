#!/usr/bin/env node

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const convexBin = path.join(webDir, 'node_modules', '.bin', 'convex');
const url = process.env.CONVEX_SELF_HOSTED_URL;
const adminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY_PROD
  || process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;

if (!url) {
  console.error('Convex deploy blocked: CONVEX_SELF_HOSTED_URL is missing.');
  process.exit(1);
}
if (!adminKey) {
  console.error('Convex deploy blocked: a self-hosted admin key is missing.');
  process.exit(1);
}
try {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('unsupported protocol');
} catch {
  console.error('Convex deploy blocked: CONVEX_SELF_HOSTED_URL is invalid.');
  process.exit(1);
}
if (!existsSync(convexBin)) {
  console.error('Convex deploy blocked: run npm ci in web first.');
  process.exit(1);
}

if (process.argv.includes('--check')) {
  console.log('Convex deploy configuration is ready.');
  process.exit(0);
}

console.log(`Deploying Convex functions to ${url}...`);
const result = spawnSync(
  convexBin,
  ['deploy', '--admin-key', adminKey, '--url', url, '--cmd', 'echo ok'],
  { cwd: webDir, env: process.env, stdio: 'inherit' },
);

if (result.error) {
  console.error(`Convex deploy failed: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status ?? 1);

// A registry model must never become selectable before its billing row
// exists. This mutation is idempotent and retains historical model IDs.
console.log('Seeding model pricing...');
const seed = spawnSync(
  convexBin,
  ['run', 'modelPricing:seed', '{}'],
  {
    cwd: webDir,
    env: {
      ...process.env,
      CONVEX_SELF_HOSTED_URL: url,
      CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
    },
    stdio: 'inherit',
  },
);
if (seed.error) {
  console.error(`Model pricing seed failed: ${seed.error.message}`);
  process.exit(1);
}
process.exit(seed.status ?? 1);
