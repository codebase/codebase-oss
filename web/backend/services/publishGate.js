/**
 * What every publish must pass, whichever route asks for it: an active paid
 * plan, and — for Codebase hosting — the launch checklist (plus a clean
 * production build in an isolated workspace for Base apps). Shared by the
 * browser route (routes/deploy.js) and the API route (routes/v1/deploys.js)
 * so an API key cannot publish past the gates the browser enforces.
 */
import { getBalance } from './creditService.js';
import { runChecklist } from './publishChecklist.js';
import {
  buildProject,
  createIsolatedPublishWorkspace,
  removeIsolatedPublishWorkspace,
  sanitizePublicBuildEnv,
} from './buildSandbox.js';
import { resolveSecretsForSandbox } from './projectSecretsService.js';
import { sanitizeBuildOutput } from '../agent/promptSanitizer.js';
import { createLogger } from '../lib/logger.js';
import { isBaseScaffold } from './scaffoldResolver.js';
import { publishedSiteUrl } from './publishedSiteHostname.js';
import { appIdEnv } from './baseAppId.js';
import { storedBuilderCode } from './builderCodeService.js';
import { precheckCodebaseOutput, prepareCodebaseOutput } from './publishBuild.js';

const log = createLogger('PublishGate');

/** A credit purchase counts as entitlement for this long after it was granted. */
export const PURCHASE_ENTITLEMENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Who may publish. The rule, in order:
 *   1. An account in dunning (`billingStatus` past_due or paused) is refused,
 *      whatever plan it is on and whatever it bought.
 *   2. Any plan other than `free` is entitled (the subscription is the purchase).
 *   3. A `free` account is entitled when it has paid for credits: either
 *      `purchasedCredits > 0` (an unspent purchased pool, from an x402 payment
 *      or a Stripe top-up) or a non-refunded top-up granted within the last
 *      30 days (`lastPurchaseAt`), so an agent that spent its x402 credits on
 *      the build can still publish it.
 *   4. Everything else — a free account that never paid — is refused with 402.
 * `isPublishEntitled` is the pure rule; the refusal wraps it for the routes.
 */
export function isPublishEntitled(entitlement, now = Date.now()) {
  if (!entitlement) return false;
  if (entitlement.billingStatus && entitlement.billingStatus !== 'active') return false;
  if (entitlement.planId && entitlement.planId !== 'free') return true;
  if (Number(entitlement.purchasedCredits) > 0) return true;
  const lastPurchaseAt = Number(entitlement.lastPurchaseAt);
  return Number.isFinite(lastPurchaseAt) && lastPurchaseAt > 0 && now - lastPurchaseAt <= PURCHASE_ENTITLEMENT_WINDOW_MS;
}

/** `{ status, body }` refusing a caller the rule above does not entitle, or null. */
export async function publishEntitlementRefusal(userId) {
  const entitlement = await getBalance(userId);
  if (isPublishEntitled(entitlement)) return null;
  return {
    status: 402,
    body: { error: 'Publishing requires an active paid plan or purchased credits.', upgradeRequired: true },
  };
}

/**
 * The publish refusals that need no build (a Codebase publish of a static
 * site without index.html, or a Next app needing a server), so a background
 * publish can still answer them synchronously. `{ status, body }` or null.
 */
export async function precheckPublish({ provider, project, projectDir }) {
  if (provider !== 'codebase') return null;
  if (isBaseScaffold(project?.scaffoldId || project?.metadata?.scaffoldId)) return null;
  const checked = await precheckCodebaseOutput({ project, projectDir });
  return checked?.refusal || null;
}

/**
 * Run the launch checks for `provider`. Returns `{ refusal }` or
 * `{ publishDir, exactRoot, cleanup }`; the caller publishes `publishDir`
 * (exactly that directory when `exactRoot`) and must call `cleanup()`
 * afterwards on every path. Codebase hosting always publishes a fresh build
 * or an allowlisted static stage (services/publishBuild.js), never the
 * project directory itself.
 */
export async function preparePublish({ provider, project, projectId, projectDir }) {
  let publishWorkspace = null;
  let publishRoot = null;
  const cleanup = async () => {
    if (!publishWorkspace) return;
    await removeIsolatedPublishWorkspace(publishWorkspace).catch((error) => {
      log.warn('Publish workspace cleanup failed', { projectId, error: error.message });
    });
  };
  if (provider !== 'codebase') return { publishDir: projectDir, cleanup };

  try {
    const scaffoldId = project?.scaffoldId || project?.metadata?.scaffoldId;
    const isBaseApp = isBaseScaffold(scaffoldId);
    const recipe = project?.recipe ?? project?.metadata?.recipe ?? undefined;
    let checklist;
    if (isBaseApp) {
      publishWorkspace = await createIsolatedPublishWorkspace(projectDir);
      const storedPublicEnv = await resolveSecretsForSandbox({
        projectId,
        scope: 'production',
        source: 'build_sandbox',
        publicOnly: true,
      });
      const projectPublicEnv = { ...storedPublicEnv };
      delete projectPublicEnv.NEXT_PUBLIC_CODEBASE_BUILDER_CODE;
      const platformBuilderCode = process.env.CODEBASE_BASE_BUILDER_CODE?.trim();
      // The owner's builder code from the Publish checklist wins over a
      // NEXT_PUBLIC_BUILDER_CODE the project env may carry.
      const ownerBuilderCode = await storedBuilderCode(projectId);
      // The fc:miniapp embed in the static HTML needs absolute URLs on the
      // domain the site is served from, and the base-kit hooks namespace their
      // writes by NEXT_PUBLIC_APP_ID; the project may still pin either.
      const productionBuildEnv = sanitizePublicBuildEnv({
        NEXT_PUBLIC_URL: publishedSiteUrl(projectId),
        ...appIdEnv(projectId),
        ...projectPublicEnv,
        ...(ownerBuilderCode ? { NEXT_PUBLIC_BUILDER_CODE: ownerBuilderCode } : {}),
        ...(platformBuilderCode
          ? { NEXT_PUBLIC_CODEBASE_BUILDER_CODE: platformBuilderCode }
          : {}),
        NEXT_PUBLIC_BASE_NETWORK: 'mainnet',
      });
      const build = await buildProject(publishWorkspace, {
        sessionId: `publish-${projectId}`,
        forceProductionBuild: true,
        buildEnv: productionBuildEnv,
      });
      if (!build.success) {
        await cleanup();
        return {
          refusal: {
            status: 400,
            body: {
              error: 'The production build failed. Fix the build error and try publishing again.',
              code: 'BUILD_FAILED',
              buildError: sanitizeBuildOutput(String(build.error || '')).slice(-2000),
            },
          },
        };
      }

      checklist = await runChecklist(publishWorkspace, {
        scaffoldId,
        recipe,
        productionBuildEnv,
        requiredBaseNetwork: 'mainnet',
      });
    } else {
      const staged = await prepareCodebaseOutput({ project, projectId, projectDir });
      if (staged.refusal) return { refusal: staged.refusal };
      publishWorkspace = staged.workspace;
      publishRoot = staged.publishRoot;
      checklist = await runChecklist(staged.checklistDir, { scaffoldId });
    }
    if (!checklist.canPublish) {
      await cleanup();
      return {
        refusal: {
          status: 400,
          body: {
            error: 'This build is not ready to publish. Fix the failed launch checks and rebuild.',
            checklist,
          },
        },
      };
    }
    if (publishRoot) return { publishDir: publishRoot, exactRoot: true, cleanup };
    return { publishDir: publishWorkspace || projectDir, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
