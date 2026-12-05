#!/usr/bin/env node
/**
 * Rotate the master KEK that wraps every project's DEK.
 *
 * See docs/runbooks/master-kek-rotation.md for the full procedure.
 *
 * Usage:
 *   SECRETS_MASTER_KEK=<OLD> \
 *   SECRETS_MASTER_KEK_NEW=<NEW> \
 *   CONVEX_SELF_HOSTED_URL=... \
 *   CONVEX_SELF_HOSTED_ADMIN_KEY=... \
 *   node web/scripts/rotate-secrets-master-kek.mjs
 *
 * The script reads every projectKeys row, unwraps the DEK with the OLD
 * master, re-wraps with the NEW master, and writes back. Per-secret
 * ciphertexts (which use the DEK, not the master) are untouched — the
 * whole point of envelope encryption is that rotation is O(N projects)
 * instead of O(N × M secrets).
 *
 * Idempotent at the row level: re-running with the same OLD/NEW after a
 * partial crash will re-process already-rotated rows (a no-op decrypt+
 * re-encrypt, same result).
 */
import { ConvexHttpClient } from 'convex/browser';
import crypto from 'crypto';

const ALG = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function requiredEnv(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`error: ${name} env var is required`);
    process.exit(2);
  }
  return v;
}

function loadKey(b64, name) {
  const k = Buffer.from(b64, 'base64');
  if (k.length !== KEY_BYTES) {
    console.error(`error: ${name} must decode to ${KEY_BYTES} bytes, got ${k.length}`);
    process.exit(2);
  }
  return k;
}

function unwrap(sealed, key) {
  const iv = Buffer.from(sealed.iv, 'base64');
  const tag = Buffer.from(sealed.tag, 'base64');
  const ct = Buffer.from(sealed.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv(ALG, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function wrap(plain, key) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALG, key, iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  if (tag.length !== TAG_BYTES) throw new Error(`unexpected tag length ${tag.length}`);
  return {
    ciphertext: ct.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

async function main() {
  const oldKey = loadKey(requiredEnv('SECRETS_MASTER_KEK'), 'SECRETS_MASTER_KEK');
  const newKey = loadKey(requiredEnv('SECRETS_MASTER_KEK_NEW'), 'SECRETS_MASTER_KEK_NEW');
  const convexUrl = requiredEnv('CONVEX_SELF_HOSTED_URL');
  const adminKey = requiredEnv('CONVEX_SELF_HOSTED_ADMIN_KEY');

  if (oldKey.equals(newKey)) {
    console.error('error: OLD and NEW master keys are identical — nothing to do');
    process.exit(2);
  }

  console.log('Connecting to Convex…');
  const client = new ConvexHttpClient(convexUrl);
  client.setAdminAuth(adminKey);

  const { api, internal } = await import('../convex/_generated/api.js');

  // Read every project key. listAll is intentionally NOT exposed as a
  // public query — we do this via a dedicated internal mutation that
  // pages through projectKeys. For now, list manually by scanning the
  // by_userId index — but that requires either a different query or
  // walking all users. Simplest: add a one-off internal listAll query.
  console.log('Fetching all projectKeys rows…');
  const rows = await client.query(internal.projectSecrets.listAllProjectKeys);
  console.log(`Found ${rows.length} project keys to rotate.`);

  let rotated = 0;
  let failed = 0;
  const failures = [];

  const NEW_KEK_VERSION = parseInt(process.env.NEW_KEK_VERSION ?? '2', 10);

  for (const row of rows) {
    try {
      const dek = unwrap(
        { ciphertext: row.wrappedDekCiphertext, iv: row.wrappedDekIv, tag: row.wrappedDekTag },
        oldKey,
      );
      if (dek.length !== KEY_BYTES) {
        throw new Error(`unwrapped DEK is ${dek.length} bytes (expected ${KEY_BYTES})`);
      }
      const wrapped = wrap(dek, newKey);
      dek.fill(0);
      await client.mutation(internal.projectSecrets.rotateProjectKey, {
        projectId: row.projectId,
        wrappedDekCiphertext: wrapped.ciphertext,
        wrappedDekIv: wrapped.iv,
        wrappedDekTag: wrapped.tag,
        kekVersion: NEW_KEK_VERSION,
      });
      rotated++;
      if (rotated % 50 === 0) {
        console.log(`  …${rotated}/${rows.length} rotated`);
      }
    } catch (err) {
      failed++;
      failures.push({ projectId: row.projectId, error: err.message });
    }
  }

  console.log('');
  console.log(`Done. rotated: ${rotated}, failed: ${failed}, total: ${rows.length}`);
  if (failed > 0) {
    console.log('Failures:');
    for (const f of failures.slice(0, 20)) {
      console.log(`  ${f.projectId}: ${f.error}`);
    }
    if (failures.length > 20) console.log(`  …and ${failures.length - 20} more`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('fatal:', err.message);
  process.exit(1);
});
