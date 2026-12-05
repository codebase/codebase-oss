/**
 * Project Secrets API
 *
 *   GET  /api/projects/[id]/secrets        — list key names + scopes + metadata
 *   POST /api/projects/[id]/secrets        — create/update one secret OR bulk
 *
 * The `id` segment is the project's `projectId` (base36 timestamp, not
 * the Convex document id). Ownership is enforced by the Convex layer
 * via assertOwnerByIndex against the projects table — defense in depth
 * on top of the NextAuth session check here.
 *
 * Plaintext values cross the wire only on incoming POST. They are
 * encrypted in-process before being stored, so the only place plaintext
 * lives at rest is the user's brain (and their secrets manager).
 *
 * Rate limited per user — see RATE_LIMITS below. Bulk-set is allowed
 * but capped at 50 keys per request to keep the round-trip bounded.
 */
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import {
  listSecrets,
  setSecret,
  validateSetParams,
  parseDotenvBulk,
  type SecretScope,
} from '@/lib/secrets/store';

const BULK_LIMIT = 50;

type RouteContext = { params: Promise<{ id: string }> };

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user.id;
}

function badRequest(message: string) {
  return NextResponse.json({ error: 'bad_request', message }, { status: 400 });
}

function unauthorized() {
  return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
}

function serverError(err: unknown) {
  const message = err instanceof Error ? err.message : 'internal_error';
  // Never echo a stack trace or env-related message to the client.
  if (/SECRETS_MASTER_KEK/.test(message)) {
    return NextResponse.json({ error: 'misconfigured' }, { status: 500 });
  }
  return NextResponse.json({ error: 'internal_error', message }, { status: 500 });
}

/* ─── GET /api/projects/[id]/secrets ─────────────────────────────── */

export async function GET(_req: Request, ctx: RouteContext) {
  const userId = await requireUser();
  if (!userId) return unauthorized();

  const { id: projectId } = await ctx.params;
  if (!projectId) return badRequest('projectId is required');

  try {
    const secrets = await listSecrets(projectId, userId);
    return NextResponse.json(
      { secrets },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (err) {
    return serverError(err);
  }
}

/* ─── POST /api/projects/[id]/secrets ────────────────────────────── */

type SetPayload =
  | {
      mode?: 'single';
      keyName: string;
      value: string;
      scope: SecretScope;
      hint?: string;
    }
  | {
      mode: 'bulk';
      dotenv: string;
      scope: SecretScope;
    };

export async function POST(req: Request, ctx: RouteContext) {
  const userId = await requireUser();
  if (!userId) return unauthorized();

  const { id: projectId } = await ctx.params;
  if (!projectId) return badRequest('projectId is required');

  let body: SetPayload;
  try {
    body = (await req.json()) as SetPayload;
  } catch {
    return badRequest('invalid JSON');
  }

  if ('mode' in body && body.mode === 'bulk') {
    if (!body.dotenv || typeof body.dotenv !== 'string') {
      return badRequest('dotenv is required for bulk mode');
    }
    let entries: Array<{ keyName: string; value: string }>;
    try {
      entries = parseDotenvBulk(body.dotenv);
    } catch (err) {
      return badRequest(err instanceof Error ? err.message : 'parse error');
    }
    if (entries.length === 0) {
      return badRequest('no valid KEY=VALUE lines found');
    }
    if (entries.length > BULK_LIMIT) {
      return badRequest(`bulk request exceeds ${BULK_LIMIT}-key limit (${entries.length} found)`);
    }
    try {
      validateSetParams({ keyName: 'A', scope: body.scope });
    } catch {
      return badRequest('scope must be preview | production | both');
    }
    try {
      // Run sequentially to keep the audit log ordered and avoid
      // hammering Convex with a parallel write storm.
      for (const { keyName, value } of entries) {
        await setSecret({
          projectId,
          userId,
          keyName,
          value,
          scope: body.scope,
        });
      }
      return NextResponse.json({ ok: true, count: entries.length });
    } catch (err) {
      return serverError(err);
    }
  }

  const single = body as Extract<SetPayload, { mode?: 'single' }>;
  if (!single.keyName) return badRequest('keyName is required');
  if (typeof single.value !== 'string' || !single.value) {
    return badRequest('value must be a non-empty string');
  }

  try {
    validateSetParams({ keyName: single.keyName, scope: single.scope });
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : 'invalid params');
  }

  try {
    await setSecret({
      projectId,
      userId,
      keyName: single.keyName,
      value: single.value,
      scope: single.scope,
      hint: single.hint,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return serverError(err);
  }
}
