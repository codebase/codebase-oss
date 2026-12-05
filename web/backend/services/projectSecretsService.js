/**
 * Project Secrets Service — backend boundary between the sandbox
 * spawners (preview / build) and the Convex projectSecrets table.
 *
 * Responsibilities:
 *   1. Fetch the project's wrapped DEK (admin auth — internal Convex)
 *   2. Unwrap the DEK with the master KEK
 *   3. Fetch encrypted secret rows for the requested scope
 *   4. Decrypt each value
 *   5. Return a plain map { KEY: VALUE } ready to spread into env
 *   6. Audit-log the access (markUsedForBuild)
 *
 * Plaintext lives only on this side of the boundary, briefly, and is
 * passed straight to the docker spawn / child_process env. We never
 * log the values — only the key names + count.
 */
import { createLogger } from '../lib/logger.js';
import { convexQuery, convexMutation } from '../lib/convexClient.js';
import { unwrapDek, decryptValue } from './projectSecretsCipher.js';

const log = createLogger('ProjectSecretsService');

let _api = null;
async function getApi() {
  if (_api) return _api;
  try {
    const mod = await import('../../convex/_generated/api.js');
    _api = { api: mod.api, internal: mod.internal };
    return _api;
  } catch {
    return null;
  }
}

/**
 * Resolve env-var injections for a project + scope. Returns an
 * object map `{ KEY: VALUE }`. On any error (missing master KEK,
 * Convex unreachable, decryption failure) returns `{}` and logs —
 * we prefer "preview starts without user secrets" over "preview
 * fails to start because secrets-store is down".
 *
 * @param {object} opts
 * @param {string} opts.projectId
 * @param {'preview'|'production'} opts.scope
 * @param {'build_sandbox'|'preview_sandbox'} opts.source
 * @param {boolean} [opts.publicOnly=false] decrypt only browser-public build vars
 * @returns {Promise<Record<string, string>>}
 */
export async function resolveSecretsForSandbox({ projectId, scope, source, publicOnly = false }) {
  if (!projectId) return {};
  const apis = await getApi();
  if (!apis) {
    log.warn('Convex API not generated — skipping secret injection', { projectId });
    return {};
  }

  let wrapped;
  try {
    // Backend has admin auth via CONVEX_SELF_HOSTED_ADMIN_KEY, so we
    // call the internal-only getter that skips the per-user ownership
    // check. The sandbox spawner is already trusted at this point —
    // it's reading on behalf of the build itself, not a specific user
    // session.
    wrapped = await convexQuery(apis.internal.projectSecrets.getProjectKeyInternal, {
      projectId,
    });
  } catch (err) {
    log.warn('Could not load wrapped DEK', { projectId, error: err.message });
    return {};
  }

  if (!wrapped) {
    // Project has no secrets configured yet — common path, not an error.
    return {};
  }

  let rows;
  try {
    rows = await convexQuery(apis.internal.projectSecrets.getForBuild, {
      projectId,
      scope: scope === 'production' ? 'production' : 'preview',
    });
  } catch (err) {
    log.warn('Could not load encrypted secrets', { projectId, error: err.message });
    return {};
  }
  if (!Array.isArray(rows) || rows.length === 0) return {};

  let dek;
  try {
    dek = unwrapDek({
      ciphertext: wrapped.wrappedDekCiphertext,
      iv: wrapped.wrappedDekIv,
      tag: wrapped.wrappedDekTag,
    });
  } catch (err) {
    // Wrong master KEK, tampered DEK, or DB corruption — never fall
    // back to plaintext or partial state. Logged for ops.
    log.error('Failed to unwrap project DEK — refusing to inject secrets', {
      projectId,
      error: err.message,
    });
    return {};
  }

  const out = {};
  const decryptedKeys = [];
  try {
    for (const row of rows) {
      if (publicOnly && !isPublicBuildEnvKey(row.keyName)) continue;
      try {
        out[row.keyName] = decryptValue(
          { ciphertext: row.valueCiphertext, iv: row.valueIv, tag: row.valueTag },
          dek,
        );
        decryptedKeys.push(row.keyName);
      } catch (err) {
        log.warn('Failed to decrypt a secret — skipping that key only', {
          projectId,
          keyName: row.keyName,
          error: err.message,
        });
      }
    }
  } finally {
    // Zero the unwrapped DEK from memory as soon as we're done.
    dek.fill(0);
  }

  // Audit log the access asynchronously — don't block sandbox spawn.
  if (decryptedKeys.length > 0) {
    convexMutation(apis.internal.projectSecrets.markUsedForBuild, {
      projectId,
      keyNames: decryptedKeys,
      source,
    }).catch((err) => {
      log.warn('Could not log secret-access audit event', {
        projectId,
        error: err.message,
      });
    });
  }

  log.info('Injecting project secrets into sandbox', {
    projectId,
    scope,
    source,
    count: decryptedKeys.length,
    keys: decryptedKeys,  // names only, never values
  });
  return out;
}

const PUBLIC_BUILD_ENV_PREFIXES = [
  'NEXT_PUBLIC_',
  'VITE_',
  'PUBLIC_',
  'REACT_APP_',
];

/** Browser-public env naming conventions supported by our static scaffolds. */
export function isPublicBuildEnvKey(key) {
  return typeof key === 'string'
    && /^[A-Z][A-Z0-9_]*$/.test(key)
    && PUBLIC_BUILD_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * Convert a `{ KEY: VALUE }` map into a flat list of docker `-e` arg
 * pairs ready to spread into a `spawn('docker', [...])` argv. Each
 * key produces two consecutive entries: `'-e'` then `'KEY=VALUE'`.
 *
 * Refuses to inject:
 *   • Keys whose names match Node/npm-internal prefixes (NODE_, npm_*,
 *     PATH, HOME, PORT, etc.) — these are set by the sandbox itself
 *     and a user override would break the runtime.
 *   • Values containing a literal newline — would corrupt the docker
 *     argv encoding.
 */
const RESERVED_PREFIXES = ['NODE_', 'npm_', 'NPM_'];
const RESERVED_EXACT = new Set([
  'PATH', 'HOME', 'PORT', 'PWD', 'USER', 'LANG', 'TERM',
  'SHELL', 'TMPDIR', 'HOSTNAME', 'LD_PRELOAD', 'LD_LIBRARY_PATH',
  'CODEBASE_PREVIEW_BASE_PATH',
]);

/**
 * List the secret key NAMES configured for a project (across both scopes).
 * Used by the system-prompt builder so the agent can see which env vars
 * are available without ever touching the encrypted values.
 *
 * Returns [] on any error — a missing secrets list is less serious than
 * blocking the build.
 *
 * @param {string} projectId
 * @returns {Promise<string[]>} sorted unique key names
 */
export async function listSecretNames(projectId) {
  if (!projectId) return [];
  const apis = await getApi();
  if (!apis) return [];
  try {
    const previewRows = await convexQuery(apis.internal.projectSecrets.getForBuild, {
      projectId,
      scope: 'preview',
    });
    const prodRows = await convexQuery(apis.internal.projectSecrets.getForBuild, {
      projectId,
      scope: 'production',
    });
    const names = new Set();
    for (const r of previewRows || []) names.add(r.keyName);
    for (const r of prodRows || []) names.add(r.keyName);
    return [...names].sort();
  } catch (err) {
    log.warn('Could not list secret names', { projectId, error: err.message });
    return [];
  }
}

export function toDockerEnvArgs(envMap) {
  const args = [];
  for (const [key, value] of Object.entries(envMap)) {
    if (RESERVED_EXACT.has(key)) {
      log.warn('Refusing to inject reserved env var', { key });
      continue;
    }
    if (RESERVED_PREFIXES.some((p) => key.startsWith(p))) {
      log.warn('Refusing to inject reserved-prefix env var', { key });
      continue;
    }
    if (typeof value !== 'string' || value.includes('\n') || value.includes('\0')) {
      log.warn('Refusing to inject env var with control characters', { key });
      continue;
    }
    args.push('-e', `${key}=${value}`);
  }
  return args;
}
