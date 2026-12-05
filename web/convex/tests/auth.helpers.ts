/**
 * Auth-aware convex-test helpers.
 *
 * The hardened Convex functions derive the caller from
 * `ctx.auth.getUserIdentity().subject` (see convex/authHelpers.ts), not from a
 * client-supplied `externalId`/`callerExternalId` arg. A bare
 * `convexTest({ schema })` harness is anonymous, so any test that hits a
 * token-gated query/mutation gets `Unauthenticated`. These helpers return a
 * harness whose calls carry a verified identity, and seed admin roles where
 * needed — centrally, so individual tests don't each reimplement it.
 *
 * Migration in a test:
 *   const t = convexTest({ schema } as any);   →   const t = testAs("acct-1");
 *   const founder = await bootstrapFounder(t);  →   const t = await seedFounder();
 *
 * The legacy `callerExternalId` args can stay in call sites (the functions
 * ignore them now); only the *harness* needs to carry identity.
 */
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import { modules } from "./test.setup";

// Founder bootstrap requires the deploy-time token (launch T0.7). Tests set
// a known value so helpers can exercise the one-time self-promotion path.
export const TEST_BOOTSTRAP_TOKEN = "test-bootstrap-token";
process.env.FOUNDER_BOOTSTRAP_TOKEN ??= TEST_BOOTSTRAP_TOKEN;

/** Identity-scoped harness: calls run as `externalId` (ctx.auth subject). */
export function testAs(externalId: string) {
  return convexTest({ schema, modules } as any).withIdentity({ subject: externalId });
}

/** Anonymous harness (no identity) — for asserting the unauthenticated path. */
export function testAnon() {
  return convexTest({ schema, modules } as any);
}

/**
 * Seed a user and promote them to founder via the bootstrap path, returning a
 * founder-scoped harness. Bootstrap self-promotion is allowed when no founder
 * exists yet and the *verified* caller equals the target (B2).
 */
export async function seedFounder(externalId = "founder-ext", email = "f@test.com") {
  const t = convexTest({ schema, modules } as any).withIdentity({ subject: externalId });
  await t.mutation(api.users.getOrCreate, { externalId, email });
  await t.mutation(api.admin.auth.assignRole, {
    targetExternalId: externalId,
    role: "founder",
    bootstrapToken: TEST_BOOTSTRAP_TOKEN,
  });
  return t;
}

/**
 * Like seedFounder but also returns the base (anonymous) harness, for tests
 * that need to exercise both an admin caller and an anonymous/other caller
 * against the *same* database.
 */
export async function seedFounderWithBase(externalId = "founder-ext", email = "f@test.com") {
  const base = convexTest({ schema, modules } as any);
  const asFounder = base.withIdentity({ subject: externalId });
  await asFounder.mutation(api.users.getOrCreate, { externalId, email });
  await asFounder.mutation(api.admin.auth.assignRole, {
    targetExternalId: externalId,
    role: "founder",
    bootstrapToken: TEST_BOOTSTRAP_TOKEN,
  });
  return { base, asFounder, externalId };
}
