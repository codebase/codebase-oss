/**
 * Backend test taxonomy.
 *
 * Tests that require LIVE infrastructure — a running Convex deployment, Redis,
 * Docker, or the real build pipeline — are "integration" tests. They cannot pass
 * in bare Vitest, so they are SKIPPED in the default (unit) gate and only run
 * when RUN_BACKEND_INTEGRATION=1 is set:
 *
 *   npm run test:backend            -> unit only (no live infra, fast, must be green)
 *   npm run test:backend:integration-> includes integration (needs live infra)
 *
 * Use these wrappers instead of a bare `describe.skip`/`it.skip` so the REASON
 * travels in the suite/test name and shows up in the runner output — an honest,
 * documented skip, never a silent one:
 *
 *   describeIntegration('oauthRoutes — needs live Convex', () => { ... })
 *   itIntegration('builds through the real pipeline — needs Docker', async () => { ... })
 */
import { describe, it } from 'vitest';

export const RUN_INTEGRATION = process.env.RUN_BACKEND_INTEGRATION === '1';

/** describe() for a suite that needs live infra; skipped (with its reason) in the unit gate. */
export const describeIntegration = RUN_INTEGRATION ? describe : describe.skip;

/** it() for a single test that needs live infra; skipped (with its reason) in the unit gate. */
export const itIntegration = RUN_INTEGRATION ? it : it.skip;
