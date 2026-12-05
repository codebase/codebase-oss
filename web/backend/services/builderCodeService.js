/**
 * The owner's own Base builder code for a project.
 *
 * Base attributes onchain activity to builders through ERC-8021: wagmi
 * appends a suffix carrying one or more `bc_…` codes to every transaction's
 * calldata, and Base rewards the codes it finds. `lib/web3/config.ts` in
 * scaffold-base already combines the platform code
 * (NEXT_PUBLIC_CODEBASE_BUILDER_CODE) and the project's own code
 * (NEXT_PUBLIC_BUILDER_CODE) into that suffix; this module stores the
 * project's code on the Convex row so publishGate can inject it into the
 * production build. Changing it takes effect at the next publish, because the
 * value is compiled into the static export.
 */
import { convexMutation, convexQuery } from '../lib/convexClient.js';

/** base.dev issues codes as `bc_` plus letters and digits. */
export const BUILDER_CODE_RE = /^bc_[A-Za-z0-9]{6,}$/;
export const BUILDER_CODE_MAX_LENGTH = 80;
/** Where the owner gets a code. */
export const BUILDER_CODE_URL = 'https://base.dev';

async function convexInternal() {
  return (await import('../../convex/_generated/api.js')).internal;
}

/**
 * Trim and validate a pasted code.
 * @returns {{ ok: true, code: string } | { ok: false, error: string }}
 */
export function normalizeBuilderCode(input) {
  const code = typeof input === 'string' ? input.trim() : '';
  if (!code) return { ok: false, error: 'Paste your builder code from base.dev (it starts with bc_).' };
  if (code.length > BUILDER_CODE_MAX_LENGTH || !BUILDER_CODE_RE.test(code)) {
    return { ok: false, error: 'A builder code is bc_ followed by at least six letters or digits, for example bc_a1b2c3d4.' };
  }
  return { ok: true, code };
}

function describe(builderCode) {
  return {
    builderCode: builderCode || null,
    platformCode: Boolean(process.env.CODEBASE_BASE_BUILDER_CODE?.trim()),
    appliesOnNextPublish: true,
    getCodeUrl: BUILDER_CODE_URL,
  };
}

/** The stored code, or null (also when Convex is unreachable: publish must not depend on it). */
export async function storedBuilderCode(projectId) {
  try {
    const row = await convexQuery((await convexInternal()).projects.getInternal, { projectId });
    const code = typeof row?.builderCode === 'string' ? row.builderCode : null;
    return code && BUILDER_CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}

/** Current state for the Publish checklist's "your builder code" step. */
export async function builderCodeStatus({ projectId }) {
  const row = await convexQuery((await convexInternal()).projects.getInternal, { projectId });
  return describe(row?.builderCode);
}

/** Validate and store. Returns `{ status, body }` so the route answers 400 with the reason. */
export async function setBuilderCode({ projectId, userId, builderCode }) {
  const verdict = normalizeBuilderCode(builderCode);
  if (!verdict.ok) return { status: 400, body: { error: verdict.error } };
  await convexMutation((await convexInternal()).projects.setBuilderCode, { projectId, userId, builderCode: verdict.code });
  return { status: 200, body: describe(verdict.code) };
}

export async function clearBuilderCode({ projectId, userId }) {
  await convexMutation((await convexInternal()).projects.setBuilderCode, { projectId, userId });
  return { status: 200, body: describe(null) };
}
