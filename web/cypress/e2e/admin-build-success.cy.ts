/// <reference types="cypress" />

/**
 * E2E tests for /admin/build-success (Q-30).
 *
 * Stubs the backend `/admin/dashboard/*` endpoints so the page-level
 * behaviour (toolbar, filter chips, trend, outcome mix, offenders
 * drawer, compare delta, share link, QA toggle) is deterministic
 * without needing Convex usage data or real infra.
 *
 * Auth model: `/admin/*` is gated by the ADMIN_PASSKEY middleware. The
 * page reads that same cookie server-side and seeds it as the dashboard
 * token, so once the passkey is accepted the dashboard auto-fetches —
 * there's no manual token-input step on the happy path. The gate test
 * below covers the no-passkey fallback where the input is still shown.
 */

type BuildSuccessFixture = typeof import('../fixtures/build-success.json');
type RecentFailuresFixture = typeof import('../fixtures/recent-failures.json');

const ADMIN_PASSKEY = Cypress.env('ADMIN_PASSKEY') as string | undefined;
const ADMIN_TOKEN = (Cypress.env('ADMIN_DASHBOARD_TOKEN') as string) || 'cypress-admin-token';
const BACKEND_BASE =
  (Cypress.env('BACKEND_HTTP_BASE') as string) || 'http://localhost:3001';
const adminDescribe = ADMIN_PASSKEY ? describe : describe.skip;

// Match either the full-origin backend URL or a same-origin proxy so the
// suite keeps working whether the frontend talks directly to :3001 or via
// a Next rewrite. The route wildcard covers query-string variations.
const BUILD_SUCCESS_URL = `${BACKEND_BASE}/admin/dashboard/build-success**`;
const RECENT_FAILURES_URL = `${BACKEND_BASE}/admin/dashboard/recent-failures**`;

function stubBuildSuccess(fixture: string = 'build-success.json') {
  cy.intercept('GET', BUILD_SUCCESS_URL, (req) => {
    req.reply({ fixture });
  }).as('buildSuccess');
}

function stubRecentFailures(fixture: string = 'recent-failures.json') {
  cy.intercept('GET', RECENT_FAILURES_URL, (req) => {
    req.reply({ fixture });
  }).as('recentFailures');
}

function seedAdminCookie() {
  if (!ADMIN_PASSKEY) return;
  // Visiting any /admin route with ?passkey= sets the persistent gate
  // cookie. Subsequent visits on the same session skip the 404 path.
  cy.visit(`/admin?passkey=${ADMIN_PASSKEY}`, { failOnStatusCode: false });
  cy.location('pathname').should('eq', '/admin');
}

adminDescribe('Admin · Build success dashboard', () => {
  before(() => {
    if (!ADMIN_PASSKEY) {
      // eslint-disable-next-line no-console
      console.warn(
        'ADMIN_PASSKEY env not set — the admin gate will return 404. ' +
          'Run with CYPRESS_ADMIN_PASSKEY=<value> or set it in cypress.env.json.',
      );
    }
  });

  beforeEach(() => {
    stubBuildSuccess();
    stubRecentFailures();
    seedAdminCookie();
  });

  describe('initial render (passkey cookie seeds the token)', () => {
    beforeEach(() => {
      cy.visit('/admin/build-success');
      cy.waitForHydration();
      // Page auto-fetches once the passkey-seeded token lands.
      cy.wait('@buildSuccess');
    });

    it('loads without crashing', () => {
      cy.assertNoCrash();
    });

    it('renders the page title and description', () => {
      cy.contains('Build Success Rate').should('be.visible');
      cy.contains('ADMIN_DASHBOARD_TOKEN').should('exist');
    });

    it('skips the manual token prompt when the passkey cookie is present', () => {
      cy.get('[data-testid="token-input"]').should('not.exist');
      cy.get('[data-testid="build-success-dashboard"]').should('exist');
    });

    it('auto-fetches on mount with a valid passkey seed', () => {
      cy.get('@buildSuccess.all').should('have.length.at.least', 1);
    });
  });

  describe('token gate fallback (no seeded cookie)', () => {
    // If the dashboard component is mounted without the passkey cookie,
    // it falls back to the manual token-input flow. We can't reach the
    // /admin/* route without the cookie (middleware 404s), but Forget-
    // token clears the in-memory token and exposes the input form.
    beforeEach(() => {
      cy.visit('/admin/build-success');
      cy.waitForHydration();
      cy.wait('@buildSuccess');
    });

    it('exposes the token input after Forget token is clicked', () => {
      cy.contains('Forget token').click();
      cy.get('[data-testid="token-input"]').should('be.visible');
      cy.get('[data-testid="unlock-button"]').should('be.disabled');
    });

    it('re-unlocks and refetches when a token is pasted back in', () => {
      cy.contains('Forget token').click();
      cy.get('[data-testid="token-input"]').type(ADMIN_TOKEN);
      cy.get('[data-testid="unlock-button"]').click();
      cy.wait('@buildSuccess');
      cy.get('[data-testid="stat-total-builds-value"]').should('have.text', '180');
    });
  });

  describe('unlocked dashboard', () => {
    beforeEach(() => {
      cy.visit('/admin/build-success');
      cy.waitForHydration();
      cy.wait('@buildSuccess');
    });

    it('renders the core summary stats', () => {
      cy.get('[data-testid="stat-total-builds-value"]').should('have.text', '180');
      cy.get('[data-testid="stat-succeeded-value"]').should('have.text', '126');
      cy.get('[data-testid="stat-overall-rate-value"]').should('have.text', '70.0%');
    });

    it('renders cost + token stats from the totals block', () => {
      cy.get('[data-testid="stat-total-spend-value"]').should('contain', '$270');
      cy.get('[data-testid="stat-per-success-value"]').should('contain', '$2.14');
      cy.get('[data-testid="stat-input-tokens-value"]').should('contain', 'k');
      cy.get('[data-testid="stat-output-tokens-value"]').should('contain', 'k');
    });

    it('renders the By model and By template tables with cost columns', () => {
      cy.contains('By model').should('be.visible');
      cy.contains('By template').should('be.visible');
      // The Spend header appears twice — once per table.
      cy.contains('Spend').should('be.visible');
      cy.contains('$/success').should('be.visible');
      cy.contains('sonnet').should('be.visible');
      cy.contains('haiku').should('be.visible');
    });

    it('shows the Failure hotspots panel when offenders are present', () => {
      cy.contains('Failure hotspots').should('be.visible');
      cy.contains('haiku').should('exist');
      cy.contains('astro').should('exist');
    });

    it('exposes the QA exclusion toggle defaulting to on', () => {
      cy.get('[data-testid="qa-toggle"]').should('be.checked');
    });
  });

  describe('interactions', () => {
    beforeEach(() => {
      cy.visit('/admin/build-success');
      cy.waitForHydration();
      cy.wait('@buildSuccess');
    });

    it('switching the window triggers a re-fetch with the new windowMs', () => {
      cy.contains('30d').click();
      cy.wait('@buildSuccess').its('request.url').should('match', /windowMs=2592000000/);
    });

    it('toggling the QA switch adds excludeQa=0 to the URL and re-fetches', () => {
      cy.get('[data-testid="qa-toggle"]').click({ force: true });
      cy.wait('@buildSuccess');
      cy.location('search').should('include', 'excludeQa=0');
    });

    it('clicking a row adds it as a filter chip and re-fetches with that model', () => {
      cy.contains('sonnet').click();
      cy.wait('@buildSuccess').its('request.url').should('include', 'model=sonnet');
      cy.contains('Filters:').should('be.visible');
    });

    it('clicking a failure hotspot opens the drawer and loads recent failures', () => {
      cy.get('[data-testid="offender-row"]').first().click();
      cy.wait('@recentFailures');
      cy.contains('Recent failures').should('be.visible');
      cy.contains(/QA failed|Failed/).should('exist');
      // The UI truncates session/user IDs to 12 chars — assert on the
      // prefix the component actually renders, not the full fixture ID.
      cy.contains('session:sess_failed_').should('exist');
    });

    it('toggling Compare surfaces the previous-window delta', () => {
      // Swap the fixture so the next fetch returns a compare payload with
      // a non-null previous block — Cypress applies the most recent stub.
      cy.intercept('GET', BUILD_SUCCESS_URL, { fixture: 'build-success-compare.json' });
      cy.contains('Compare').click();
      cy.location('search').should('include', 'compare=1');
      // Overall rate stat now sits next to an up/down delta badge.
      cy.get('[data-testid="stat-overall-rate"]').should('contain', 'pp');
    });
  });

  describe('accessibility', () => {
    // Scope to the dashboard container so the admin-shell chrome (global
    // "Not signed in" banner, nav, search box) isn't measured as part of
    // this page's a11y surface — it's covered by the admin shell's own
    // suite and brings third-party styling we don't control here.
    const SCOPE = '[data-testid="build-success-dashboard"]';

    it('unlocked dashboard passes WCAG 2.1 AA', () => {
      cy.visit('/admin/build-success');
      cy.waitForHydration();
      cy.wait('@buildSuccess');
      cy.checkAccessibility(SCOPE);
    });

    it('token-input fallback passes WCAG 2.1 AA', () => {
      cy.visit('/admin/build-success');
      cy.waitForHydration();
      cy.wait('@buildSuccess');
      cy.contains('Forget token').click();
      cy.get('[data-testid="token-input"]').should('be.visible');
      cy.checkAccessibility(SCOPE);
    });
  });
});
