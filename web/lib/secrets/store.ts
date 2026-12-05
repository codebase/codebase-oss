/**
 * Project Secrets Store — server-side helpers that bridge the
 * Phase 1 crypto layer to the Phase 2 Convex tables.
 *
 * Used by:
 *   • /api/projects/[id]/secrets route handlers (Next.js)
 *   • Future: rotation job (re-wraps DEKs on master KEK rotation)
 *
 * NOT used by the build/preview sandbox — those call the internal
 * Convex queries directly (see web/backend/agent/...) so the heavy
 * Express runtime path stays in the existing convexClient pattern.
 */
import { ConvexHttpClient } from 'convex/browser';
import type { FunctionReference } from 'convex/server';
import { internal } from '@/convex/_generated/api';
import {
  generateDek,
  wrapDek,
  unwrapDek,
  encryptValue,
  fingerprint,
  type Sealed,
} from './crypto';

const KEK_VERSION = 1; // bump when master KEK is rotated; rotation job re-wraps everything

/**
 * Admin-keyed Convex client. projectSecrets is internal-only, and the public
 * `ConvexHttpClient` signatures accept `FunctionReference<_, "public">` — so the
 * admin client is surfaced through a type that also admits internal refs while
 * preserving each function's inferred return type.
 */
type AdminConvexClient = {
  query<Args extends Record<string, unknown>, Ret>(
    ref: FunctionReference<'query', 'internal' | 'public', Args, Ret>,
    args: Args,
  ): Promise<Ret>;
  mutation<Args extends Record<string, unknown>, Ret>(
    ref: FunctionReference<'mutation', 'internal' | 'public', Args, Ret>,
    args: Args,
  ): Promise<Ret>;
};

function getConvexClient(): AdminConvexClient {
  const url =
    process.env.CONVEX_SELF_HOSTED_URL ||
    process.env.NEXT_PUBLIC_CONVEX_URL ||
    process.env.CONVEX_URL;
  if (!url) throw new Error('Convex URL is not configured');
  const client = new ConvexHttpClient(url);
  const adminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  if (adminKey) {
    (client as unknown as { setAdminAuth: (key: string) => void }).setAdminAuth(adminKey);
  }
  return client as unknown as AdminConvexClient;
}

export type SecretScope = 'preview' | 'production' | 'both';

export type SecretSummary = {
  keyName: string;
  scope: SecretScope;
  hint?: string;
  valueFingerprint: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
};

/* ─── DEK resolution ─────────────────────────────────────────────── */

/**
 * Fetch the wrapped DEK for a project, or generate+store one if none
 * exists yet. Returns the unwrapped DEK as a Buffer ready to encrypt
 * with. Caller MUST have already authenticated and verified the
 * project belongs to `userId` — the Convex mutations re-check
 * ownership for defense in depth.
 */
async function getOrCreateDek(projectId: string, userId: string): Promise<Buffer> {
  const client = getConvexClient();
  // The row stores the wrapped DEK under wrappedDek* columns; Sealed is the
  // {ciphertext, iv, tag} shape unwrapDek expects, so map between them.
  const wrapped = await client.query(internal.projectSecrets.getProjectKey, {
    projectId,
    callerUserId: userId,
  });

  if (wrapped) {
    return unwrapDek({
      ciphertext: wrapped.wrappedDekCiphertext,
      iv: wrapped.wrappedDekIv,
      tag: wrapped.wrappedDekTag,
    } as Sealed);
  }

  // First secret for this project — generate + wrap + persist.
  const dek = generateDek();
  try {
    const wrappedDek = wrapDek(dek);
    await client.mutation(internal.projectSecrets.ensureProjectKey, {
      projectId,
      callerUserId: userId,
      wrappedDekCiphertext: wrappedDek.ciphertext,
      wrappedDekIv: wrappedDek.iv,
      wrappedDekTag: wrappedDek.tag,
      kekVersion: KEK_VERSION,
    });
    // Concurrent first saves may propose different keys; ensure keeps one.
    const canonical = await client.query(internal.projectSecrets.getProjectKey, {
      projectId,
      callerUserId: userId,
    });
    if (!canonical) throw new Error('Project encryption key unavailable');
    return unwrapDek({
      ciphertext: canonical.wrappedDekCiphertext,
      iv: canonical.wrappedDekIv,
      tag: canonical.wrappedDekTag,
    } as Sealed);
  } finally {
    dek.fill(0);
  }
}

/* ─── public API ─────────────────────────────────────────────────── */

/**
 * List a project's secrets — never returns values, only names and
 * metadata. Safe to return directly to a workspace UI client.
 */
export async function listSecrets(projectId: string, userId: string): Promise<SecretSummary[]> {
  const client = getConvexClient();
  const rows = (await client.query(internal.projectSecrets.listForProject, {
    projectId,
    callerUserId: userId,
  })) as Array<{
    keyName: string;
    scope: SecretScope;
    hint?: string;
    valueFingerprint: string;
    createdAt: number;
    updatedAt: number;
    lastUsedAt?: number;
  }>;
  return rows;
}

/**
 * Set (create or update) a secret. Encrypts on the way in; Convex
 * never sees the plaintext.
 *
 * Throws if the value is empty, the key name is malformed, or the
 * project isn't owned by the caller (the Convex layer enforces).
 */
export async function setSecret(params: {
  projectId: string;
  userId: string;
  keyName: string;
  value: string;
  scope: SecretScope;
  hint?: string;
}): Promise<void> {
  if (!params.value) throw new Error('value cannot be empty');
  if (params.value.length > 16 * 1024) {
    throw new Error('value too large (max 16 KiB)');
  }
  const dek = await getOrCreateDek(params.projectId, params.userId);
  try {
    const sealed = encryptValue(params.value, dek);
    const client = getConvexClient();
    await client.mutation(internal.projectSecrets.setSecret, {
      projectId: params.projectId,
      callerUserId: params.userId,
      keyName: params.keyName,
      valueCiphertext: sealed.ciphertext,
      valueIv: sealed.iv,
      valueTag: sealed.tag,
      valueFingerprint: fingerprint(params.value),
      hint: params.hint,
      scope: params.scope,
    });
  } finally {
    // Zero the DEK ASAP so a heap dump after this point doesn't
    // contain a usable key.
    dek.fill(0);
  }
}

/**
 * Delete a secret by key name. No-op if it didn't exist.
 */
export async function deleteSecret(params: {
  projectId: string;
  userId: string;
  keyName: string;
}): Promise<void> {
  const client = getConvexClient();
  await client.mutation(internal.projectSecrets.deleteSecret, {
    projectId: params.projectId,
    callerUserId: params.userId,
    keyName: params.keyName,
  });
}

/**
 * Recent audit events for a project. Read-only, never includes
 * ciphertext or values.
 */
export async function recentEvents(
  projectId: string,
  userId: string,
  limit?: number,
): Promise<
  Array<{ keyName: string; action: string; source: string; timestamp: number }>
> {
  const client = getConvexClient();
  return (await client.query(internal.projectSecrets.recentEvents, {
    projectId,
    callerUserId: userId,
    limit,
  })) as Array<{ keyName: string; action: string; source: string; timestamp: number }>;
}

/* ─── validation ─────────────────────────────────────────────────── */

const KEY_NAME_RE = /^[A-Z][A-Z0-9_]*$/;
const SCOPES: SecretScope[] = ['preview', 'production', 'both'];

/**
 * Validate user-supplied parameters before reaching the crypto layer.
 * Throws human-readable Errors that should be surfaced as 400s.
 */
export function validateSetParams(params: { keyName: string; scope: string }): asserts params is {
  keyName: string;
  scope: SecretScope;
} {
  if (!params.keyName || typeof params.keyName !== 'string') {
    throw new Error('keyName is required');
  }
  if (!KEY_NAME_RE.test(params.keyName)) {
    throw new Error(
      `keyName "${params.keyName}" is invalid. Env var names must be UPPER_SNAKE_CASE: start with a letter, then letters/digits/underscores.`,
    );
  }
  if (params.keyName.length > 64) {
    throw new Error(`keyName too long (${params.keyName.length} > 64)`);
  }
  if (!SCOPES.includes(params.scope as SecretScope)) {
    throw new Error(`scope must be one of: ${SCOPES.join(', ')}`);
  }
}

/**
 * Parse a .env-style multiline string into a list of {keyName, value}
 * tuples. Used by the bulk-paste UI mode.
 *
 *  - Skips blank lines and lines starting with `#`
 *  - Strips matching single or double quotes around values
 *  - Strips a leading `export ` prefix
 *  - Throws if any line is malformed (so the user sees the bad line)
 */
export function parseDotenvBulk(raw: string): Array<{ keyName: string; value: string }> {
  const out: Array<{ keyName: string; value: string }> = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = (lines[i] ?? '').trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice('export '.length).trim();
    const eqIdx = line.indexOf('=');
    if (eqIdx < 1) throw new Error(`line ${i + 1}: expected KEY=VALUE, got: ${line.slice(0, 40)}`);
    const keyName = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    // Strip matching outer quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!KEY_NAME_RE.test(keyName)) {
      throw new Error(`line ${i + 1}: "${keyName}" is not a valid env var name`);
    }
    out.push({ keyName, value });
  }
  return out;
}
