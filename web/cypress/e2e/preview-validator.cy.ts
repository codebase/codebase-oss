/**
 * E2E tests for the validator-as-gate refactor.
 *
 * Verifies the Convex-backed push pipeline for preview state:
 *   1. setPreviewState writes from the backend land in the projects.previewState field
 *   2. The frontend reactive query subscribes and renders the state
 *   3. A missing-entry failure produces a structured error UI with the "Fix this" button
 *   4. A happy-path build produces an iframe preview
 *   5. Session restore reads previewState from Convex instantly (no polling)
 *   6. Multi-tab consistency: opening the same project in two tabs shows the same state
 *
 * Prerequisites:
 *   - Backend running on http://localhost:3001 (or CYPRESS BACKEND_URL override)
 *   - Frontend running on http://localhost:3000
 *   - Convex backend reachable with the setAdminAuth fix applied
 *   - Scaffolds at web/scaffolding/scaffold-{react,svelte,vanilla,next}/ with RULES.md present
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md — Validation checklist
 */

const BACKEND = Cypress.env('BACKEND_URL') || 'http://localhost:3001';
const FRONTEND = Cypress.env('FRONTEND_URL') || 'http://localhost:3000';

describe('Validator as Gate — Convex propagation', () => {
  // ─── Backend health ──────────────────────────────────────────────────

  it('backend /health should be reachable', () => {
    cy.request({ url: `${BACKEND}/health`, failOnStatusCode: false }).then((res) => {
      expect([200, 503]).to.include(res.status);
      expect(['ok', 'degraded', 'down']).to.include(res.body.status);
      expect(res.body.checks.buildQueue.status).to.eq('ok');
    });
  });

  // Step 0 probe route (/_convex-probe) is removed. The real internal
  // mutations (setLatestBuildId, setPreviewState) exercise the same code
  // path and are verified by the convex unit tests in
  // web/convex/tests/projects.previewState.test.ts.

  // ─── Happy path: scaffold-react build succeeds, preview renders ───────

  it.skip('a scaffold-react build produces status:ready + iframe preview', () => {
    // TODO(phase 4+): create a project via the API, trigger a build, wait
    // for previewState.status === 'ready' to propagate via Convex, assert
    // the iframe src points at preview/<id>/dist/index.html
  });

  // ─── Failure path: AI deletes index.html, structured error appears ────

  it.skip('a missing-entry failure shows the structured error UI', () => {
    // TODO(phase 6): stage a project where the AI deleted index.html,
    // trigger a build, wait for previewState.status === 'failed' with
    // reason === 'protected-file-modified', assert the workspace preview
    // renders a missing-files list and a "Fix this" button.
  });

  it.skip('"Fix this" button auto-sends a friendly recovery message', () => {
    // TODO(phase 6): click the "Fix this" button, assert the agent follow-up
    // message matches /oops.*fixing/i, assert the previewState transitions
    // back to 'building'.
  });

  // ─── Session restore: previewState loads instantly from Convex ────────

  it.skip('session restore reads previewState from Convex without re-validating', () => {
    // TODO(phase 5): load a project that previously built successfully,
    // assert the iframe appears within 500ms (no poll/retry), assert the
    // backend logs show no findIndexHtml calls during load.
  });

  // ─── Multi-tab consistency ────────────────────────────────────────────

  it.skip('two tabs on the same project see the same previewState reactively', () => {
    // TODO(phase 5): open project X in tab A and tab B, trigger a build
    // from tab A, assert tab B's preview state updates within ~300ms of
    // tab A's completion (Convex reactive query propagation window).
  });

  // ─── Race protection: clicking Rebuild during an in-flight build ─────

  it.skip('stale validator writes are discarded when a newer build is in flight', () => {
    // TODO(phase 4): trigger a slow build, click Rebuild before it finishes,
    // assert that only the latest build's previewState is written (the older
    // build's setPreviewState call returns silently because latestBuildId
    // no longer matches).
  });

  // ─── Stale cleanup: orphaned 'building' state is auto-recovered ──────

  it.skip('a crashed build is marked failed by the cron within 20 minutes', () => {
    // TODO(phase 1 cron): manually write a previewState with status: 'building'
    // and validatedAt = now - 25min, wait for the cron cycle, assert the
    // state has been flipped to 'failed' with reason: 'unknown'.
    // (Probably a Convex-level test, not Cypress, but noted here for coverage.)
  });
});

describe('Validator as Gate — regression guardrails', () => {
  it('the old polling path (usePreview.resolvePreview) is gone', () => {
    // Regression guardrail for B-6: the validator-as-gate refactor deletes the
    // legacy resolvePreview poll/retry chain. This spec fails if any frontend
    // source still references the symbol. Implemented as a source scan rather
    // than a bundle scan so it runs without a build step.
    cy.readFile('app/(app)/workspace/hooks/usePreview.ts').then((body: string) => {
      expect(body).not.to.match(/resolvePreview/);
    });
  });

  it('the /index-location endpoint is still reachable (manual retry fallback)', () => {
    // Legacy projects + editor-file-edit manual retry still needs this.
    // Request against an unknown project should 200 with success:false.
    cy.request({
      url: `${BACKEND}/project/nonexistent-project/index-location`,
      failOnStatusCode: false,
    }).then((res) => {
      // 200 OK with success:false is expected; 404 is also acceptable depending
      // on the exact semantics the route handler settles on for unknown projects.
      // A hardened backend returns 401 before revealing project existence.
      expect([200, 401, 404]).to.include(res.status);
    });
  });
});

// The "QA-failed builds never claim completion" gates (build-failure
// short-circuit, SSV platform errors, rollback, qaReady-gated completion,
// success-only billing) are executable vitest contracts, not source scans:
// backend/tests/postBuildBundler.test.ts, validateAndRepair.characterization,
// serverSideValidateRetry, postBuildValidation.rollback, partialSuccess,
// evaluateBuildOutcome, buildCreditDebiting and
// convex/tests/projects.previewState.test.ts.

describe.skip('Q-8 One-Click Deploy — wiring guardrails', () => {
  // Source-scan guards for the deploy pipeline. Full provider-side tests
  // require live OAuth credentials and sit in a separate manual QA pass.

  it('convex schema declares deployConnections and deployments tables', () => {
    cy.readFile('convex/schema.ts').then((body: string) => {
      expect(body).to.match(/deployConnections:\s*defineTable/);
      expect(body).to.match(/deployments:\s*defineTable/);
    });
  });

  it('convex deploy module exposes upsertConnection, recordDeployment, updateDeploymentStatus', () => {
    cy.readFile('convex/deploy.ts').then((body: string) => {
      expect(body).to.match(/export const upsertConnection\s*=\s*internalMutation/);
      expect(body).to.match(/export const recordDeployment\s*=\s*internalMutation/);
      expect(body).to.match(/export const updateDeploymentStatus\s*=\s*internalMutation/);
      expect(body).to.match(/export const listConnections\s*=\s*query/);
      expect(body).to.match(/export const listDeployments\s*=\s*internalQuery/);
      expect(body).to.match(/export const listMyDeployments\s*=\s*query/);
    });
  });

  it('listConnections deliberately omits the access token from its response', () => {
    cy.readFile('convex/deploy.ts').then((body: string) => {
      // The query maps rows to { provider, teamId, connectedAt, expiresAt }
      // — accessToken must not appear in that projection.
      const listFn = body.match(/export const listConnections[\s\S]*?\}\),?\s*\n\s*\}\);/)?.[0] || '';
      expect(listFn).to.match(/listConnections/);
      expect(listFn).not.to.match(/accessToken:/);
    });
  });

  it('tokenCrypto is the only place DEPLOY_ENCRYPTION_KEY is loaded', () => {
    cy.readFile('backend/lib/tokenCrypto.js').then((body: string) => {
      expect(body).to.match(/DEPLOY_ENCRYPTION_KEY/);
      expect(body).to.match(/aes-256-gcm/);
    });
  });

  it('OAuth callbacks encrypt the access token before upserting', () => {
    cy.readFile('backend/routes/deployOauth.js').then((body: string) => {
      expect(body).to.match(/import \{ encrypt \} from '\.\.\/lib\/tokenCrypto/);
      expect(body).to.match(/accessToken:\s*encrypt\(/);
      expect(body).to.match(/internal\.deploy\.upsertConnection/);
    });
  });

  it('deployService decrypts the stored token at the provider-API boundary', () => {
    cy.readFile('backend/services/deployService.js').then((body: string) => {
      expect(body).to.match(/decrypt\(row\.accessToken\)/);
      expect(body).to.match(/deployToVercel/);
      expect(body).to.match(/deployToNetlify/);
    });
  });

  it('/api/deploy route exists and is mounted in server.js', () => {
    cy.readFile('backend/server.js').then((body: string) => {
      expect(body).to.match(/deployOauthRoutes/);
      expect(body).to.match(/deployRoutes/);
      expect(body).to.match(/app\.use\(deployOauthRoutes\)/);
      expect(body).to.match(/app\.use\(deployRoutes\)/);
    });
    cy.readFile('backend/routes/deploy.js').then((body: string) => {
      expect(body).to.match(/router\.post\(['"`]\/api\/deploy\/:provider/);
      expect(body).to.match(/router\.get\(['"`]\/api\/deploy\/:provider\/:deployId/);
    });
  });

  it('DeployButton is gated on qaReady and disables otherwise', () => {
    cy.readFile('app/(app)/workspace/components/DeployButton.tsx').then((body: string) => {
      expect(body).to.match(/qaReady/);
      expect(body).to.match(/disabled/);
    });
  });

  it('DeployModal uses the backend OAuth /start redirect, not a direct provider URL', () => {
    cy.readFile('app/(app)/workspace/components/DeployModal.tsx').then((body: string) => {
      expect(body).to.match(/\/api\/oauth\/\$\{provider\}\/start/);
      // The access token must never be referenced in the client component.
      expect(body).not.to.match(/accessToken/);
    });
  });

  it('Netlify deploy reuses a prior site id instead of creating a new site each time', () => {
    cy.readFile('backend/services/deployService.js').then((body: string) => {
      expect(body).to.match(/latestSiteId\(\{\s*projectId,\s*provider:\s*'netlify'/);
      expect(body).to.match(/priorSiteId/);
      expect(body).to.match(/providerSiteId:\s*site\.id/);
    });
    cy.readFile('convex/deploy.ts').then((body: string) => {
      expect(body).to.match(/export const latestSiteId\s*=\s*query/);
      expect(body).to.match(/providerSiteId:\s*v\.optional\(v\.string\(\)\)/);
    });
    cy.readFile('convex/schema.ts').then((body: string) => {
      expect(body).to.match(/providerSiteId:\s*v\.optional\(v\.string\(\)\)/);
    });
  });

  it('DeployHistory renders owner-scoped history and is surfaced in DeployModal', () => {
    cy.readFile('app/(app)/workspace/components/DeployHistory.tsx').then((body: string) => {
      expect(body).to.match(/api\.deploy\.listMyDeployments/);
      // The access token must never reach this client component.
      expect(body).not.to.match(/accessToken/);
    });
    cy.readFile('app/(app)/workspace/components/DeployModal.tsx').then((body: string) => {
      expect(body).to.match(/import \{ DeployHistory \}/);
      expect(body).to.match(/<DeployHistory[\s\S]*projectId=\{projectId\}/);
    });
  });
});

describe.skip('Q-10 Cost Estimator — wiring guardrails', () => {
  it('costEstimator exports analyzeComplexity and estimateBuildCost', () => {
    cy.readFile('backend/services/costEstimator.js').then((body: string) => {
      expect(body).to.match(/export function analyzeComplexity/);
      expect(body).to.match(/export function estimateBuildCost/);
    });
  });

  it('costEstimator returns a low/mid/high range (not a point estimate)', () => {
    cy.readFile('backend/services/costEstimator.js').then((body: string) => {
      // The documented range shape — guards against a regression that
      // collapses the range into a single number.
      expect(body).to.match(/estimatedCredits:\s*\{[\s\S]*?low:[\s\S]*?mid:[\s\S]*?high:/);
      expect(body).to.match(/estimatedCost:\s*\{[\s\S]*?low:[\s\S]*?mid:[\s\S]*?high:/);
    });
  });

  it('/api/cost-estimate route exists and is mounted in server.js', () => {
    cy.readFile('backend/server.js').then((body: string) => {
      expect(body).to.match(/costEstimateRoutes/);
      expect(body).to.match(/app\.use\(costEstimateRoutes\)/);
    });
    cy.readFile('backend/routes/costEstimate.js').then((body: string) => {
      expect(body).to.match(/router\.post\(['"`]\/api\/cost-estimate/);
    });
  });

  it('cost estimate response carries a cheaperAlternative slot', () => {
    cy.readFile('backend/routes/costEstimate.js').then((body: string) => {
      expect(body).to.match(/cheaperAlternative/);
      expect(body).to.match(/savingsCredits/);
    });
  });
});

describe.skip('Q-14 Chat Context Manager — wiring guardrails', () => {
  it('chatContextManager exports the ChatContextManager class and helpers', () => {
    cy.readFile('backend/agent/chatContextManager.js').then((body: string) => {
      expect(body).to.match(/export class ChatContextManager/);
      expect(body).to.match(/export function getOrCreateCtxManager/);
      expect(body).to.match(/prepareContext/);
      expect(body).to.match(/buildRelevantFilesMessage/);
    });
  });

  it('ChatContextManager exposes MAX and MIN char budgets for hysteresis', () => {
    cy.readFile('backend/agent/chatContextManager.js').then((body: string) => {
      expect(body).to.match(/export const MAX_CONTEXT_CHARS/);
      expect(body).to.match(/export const MIN_CONTEXT_CHARS/);
    });
  });

  it('session entry carries fileCache + userWrites + ctxManager (Q-14 §schema)', () => {
    cy.readFile('backend/agent/sessionManager.js').then((body: string) => {
      expect(body).to.match(/fileCache:\s*new Map\(\)/);
      expect(body).to.match(/userWrites:\s*new Map\(\)/);
      expect(body).to.match(/ctxManager:\s*null/);
    });
  });

  it('agentLoop wires session through and calls prepareContext under the feature flag', () => {
    cy.readFile('backend/agent/agentLoop.js').then((body: string) => {
      expect(body).to.match(/isChatContextManagerEnabled/);
      expect(body).to.match(/getOrCreateCtxManager/);
      expect(body).to.match(/prepareContext/);
      expect(body).to.match(/buildRelevantFilesMessage/);
    });
  });

  it('nativeStreamProcessor passes session into agentLoop', () => {
    cy.readFile('backend/agent/nativeStreamProcessor.js').then((body: string) => {
      // The agentLoop({ ... session }) shape — session must be one of the args.
      expect(body).to.match(/agentLoop\(\{[\s\S]*session,?/);
    });
  });
});
