import { ConvexHttpClient } from 'convex/browser';
import type { FunctionReference } from 'convex/server';
import { internal } from '@/convex/_generated/api';

/**
 * Provisions the dev-bypass operator row in Convex (see
 * convex/admin/devBypass.ts). Called from /api/convex-token right before the
 * first bypass token is minted, so a fresh checkout gets a working /admin with
 * no manual seeding step.
 *
 * Memoized per process — the mutation is idempotent, but the token endpoint is
 * hit on every page load and this is a dev convenience, not a hot path.
 */
let provisioned: Promise<boolean> | null = null;

async function provision(): Promise<boolean> {
  const url =
    process.env.CONVEX_SELF_HOSTED_URL ||
    process.env.NEXT_PUBLIC_CONVEX_URL ||
    process.env.CONVEX_URL;
  const adminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  if (!url || !adminKey) return false;

  const client = new ConvexHttpClient(url);
  (client as unknown as { setAdminAuth: (k: string) => void }).setAdminAuth(adminKey);
  await client.mutation(
    internal.admin.devBypass.ensureOperator as unknown as FunctionReference<'mutation'>,
    {},
  );
  return true;
}

export async function ensureDevBypassOperator(): Promise<boolean> {
  if (!provisioned) {
    // Retry on the next request rather than caching a transient failure
    // (Convex still booting is the common case during `dev.sh` startup).
    provisioned = provision().catch((err) => {
      provisioned = null;
      console.warn('[dev-bypass] could not provision operator row:', (err as Error).message);
      return false;
    });
  }
  return provisioned;
}
