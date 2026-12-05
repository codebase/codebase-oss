/**
 * tRPC Context — created per request.
 *
 * Identity model:
 *   - Authed users: ctx.userId comes from a verified bearer JWT
 *     (Authorization / x-api-key). No JWT → no real identity.
 *   - Anon users: ctx.userId comes from an x-user-id header that
 *     matches the `anon_<uuid>` shape. There is no auth value to
 *     impersonate (anon IDs are random per-device, scoped to free
 *     tier), so accepting them by shape is safe and unblocks every
 *     authedProcedure for unauthenticated visitors.
 *
 * Older versions accepted any x-user-id without shape validation,
 * letting any caller impersonate any authed user. The anon-only
 * acceptance preserves that fix while restoring anon read/write.
 */
import type { CreateExpressContextOptions } from '@trpc/server/adapters/express';
import { verifyJWT } from '../routes/oauth.js';

export interface Context {
  userId: string | null;
  req: CreateExpressContextOptions['req'];
  res: CreateExpressContextOptions['res'];
}

const ANON_USER_ID = /^anon_[a-f0-9-]{8,}$/;

export async function createContext({ req, res }: CreateExpressContextOptions): Promise<Context> {
  const authHeader = (req.headers.authorization as string) || '';
  const xApiKey = (req.headers['x-api-key'] as string) || '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length)
    : xApiKey;
  const payload: { sub?: string } | null = token ? verifyJWT(token) : null;
  let userId = payload?.sub ?? null;

  // Anon fallback: accept x-user-id only when it matches the
  // anon_<uuid> shape AND no JWT was presented. Authed callers who
  // also send x-user-id are ignored — JWT wins.
  if (!userId) {
    const xUserId = (req.headers['x-user-id'] as string) || '';
    if (xUserId && ANON_USER_ID.test(xUserId)) {
      userId = xUserId;
    }
  }

  return { userId, req, res };
}
