/// <reference types="cypress" />

/**
 * E2E: the sidebar shows the same sections on every route group.
 *
 * `/frameworks` and `/gallery` render inside the `(app)/(shell)` route group
 * and get AppLayout, which resolves "Current Project" from Convex. `/` and
 * `/downloads` render MarketingLayout instead, and both are Lighthouse-gated public
 * pages that deliberately never mount a Convex client — so they used to drop the
 * Current Project section entirely and the sidebar visibly changed shape as you
 * navigated between them.
 *
 * The shell now persists what it resolved and the marketing sidebar reads that
 * snapshot back. These specs pin both halves: the marketing routes render from
 * the snapshot with no Convex, and (on a real stack) a shell visit populates the
 * snapshot so the two surfaces agree.
 */

const SNAPSHOT_KEY = 'codebase-current-project';
const COLLAPSE_KEY = 'codebase-sidebar-collapsed';
const PROJECT_NAME = 'habit-coach-that-turns';

const MARKETING_ROUTES = ['/', '/downloads'];
const SHELL_ROUTES = ['/frameworks', '/gallery'];

function seed(win: Window, snapshot: unknown, collapsed = false) {
  win.localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed));
  if (snapshot === null) {
    win.localStorage.removeItem(SNAPSHOT_KEY);
    return;
  }
  win.localStorage.setItem(
    SNAPSHOT_KEY,
    JSON.stringify({ state: { currentProject: snapshot }, version: 1 }),
  );
}

function visitWith(url: string, snapshot: unknown, collapsed = false) {
  cy.visit(url, { onBeforeLoad: (win) => seed(win, snapshot, collapsed) });
  cy.waitForHydration();
}

const SNAPSHOT = { projectId: 'proj_e2e_1', name: PROJECT_NAME, uuid: 'uuid-e2e-1' };

describe('Sidebar Current Project parity', () => {
  MARKETING_ROUTES.forEach((route) => {
    it(`shows the Current Project section on ${route} without a Convex client`, () => {
      visitWith(route, SNAPSHOT);

      cy.get('[data-testid="current-project-item"]').should('be.visible');
      cy.get('[data-testid="current-project-item"]').should('contain.text', PROJECT_NAME);
      cy.contains('Current Project').should('be.visible');
      cy.get('[data-testid="build-indicator"]').should('exist');
    });

    it(`shows the collapsed rail indicator on ${route}`, () => {
      visitWith(route, SNAPSHOT, true);

      cy.get('[data-testid="current-project-collapsed"]')
        .should('exist')
        .should('have.attr', 'aria-label', PROJECT_NAME);
    });

    it(`omits the section on ${route} when no project has been resolved`, () => {
      visitWith(route, null);

      // The rest of the sidebar still renders — this is the empty state, not a
      // missing sidebar.
      cy.contains('Frameworks').should('be.visible');
      cy.get('[data-testid="current-project-item"]').should('not.exist');
    });
  });

  it('keeps the section across a marketing -> shell -> marketing navigation', () => {
    visitWith('/downloads', SNAPSHOT);
    cy.get('[data-testid="current-project-item"]').should('contain.text', PROJECT_NAME);

    // Navigating into the shell must not blank the snapshot while Convex loads.
    cy.visit('/frameworks');
    cy.waitForHydration();

    cy.visit('/downloads');
    cy.waitForHydration();
    cy.get('[data-testid="current-project-item"]').should('exist');
  });

  it('opens the project by uuid from a marketing route', () => {
    visitWith('/downloads', SNAPSHOT);

    cy.get('[data-testid="current-project-item"]').click();
    // The workspace route is heavy and compiles on first hit in dev; the default
    // 10s command timeout is not enough for a cold /workspace/<uuid>.
    cy.url({ timeout: 60000 }).should('include', '/workspace/uuid-e2e-1');
  });
});

// Round-tripping through Convex needs a live stack with a real project, so this
// half only runs under CYPRESS_REAL_STACK=true.
const describeRealStack = Cypress.env('realStack') === true ? describe : describe.skip;

describeRealStack('Sidebar Current Project round-trip', () => {
  it('populates the marketing snapshot from what the app shell resolved', () => {
    // Start clean so anything rendered later came from the shell, not a seed.
    cy.visit('/frameworks', { onBeforeLoad: (win) => seed(win, null) });
    cy.waitForHydration();

    cy.get('[data-testid="current-project-item"]', { timeout: 20000 }).should('exist');
    cy.get('[data-testid="current-project-item"]')
      .invoke('text')
      .then((shellText) => {
        cy.visit('/downloads');
        cy.waitForHydration();
        cy.get('[data-testid="current-project-item"]')
          .should('exist')
          .invoke('text')
          .should('eq', shellText);
      });
  });

  SHELL_ROUTES.forEach((route) => {
    it(`still renders the live Current Project on ${route}`, () => {
      cy.visit(route);
      cy.waitForHydration();
      cy.get('[data-testid="current-project-item"]', { timeout: 20000 }).should('exist');
    });
  });
});
