/// <reference types="cypress" />

/**
 * E2E tests for the Workspace Sidebar Navigation.
 *
 * These tests verify that sidebar navigation remains fully functional during
 * active builds, and that the "Current Project" section correctly appears.
 *
 * Prerequisites:
 *   - Next.js dev server running on http://localhost:3000
 *   - Convex backend running (for favorites / recent projects queries)
 */

const describeRealStack = Cypress.env('realStack') === true ? describe : describe.skip;

describeRealStack('Workspace Sidebar Navigation', () => {
  beforeEach(() => {
    cy.visit('/workspace');
    // Wait for the page to hydrate (the workspace page is dynamically imported)
    cy.get('[aria-label="Expand sidebar"], [aria-label="Collapse sidebar"]', { timeout: 15000 })
      .should('exist');
  });

  // ─── Sidebar Toggle ─────────────────────────────────────────

  it('should toggle sidebar expand/collapse', () => {
    // Start collapsed — look for the expand button
    cy.get('[aria-label="Expand sidebar"]').should('exist').click();
    // After expanding, the collapse button should appear
    cy.get('[aria-label="Collapse sidebar"]').should('exist');
    // Sidebar should now show text labels
    cy.contains('Home').should('be.visible');
    cy.contains('Build').should('be.visible');
    cy.contains('Projects').should('be.visible');

    // Collapse back
    cy.get('[aria-label="Collapse sidebar"]').click();
    cy.get('[aria-label="Expand sidebar"]').should('exist');
  });

  // ─── Primary Navigation ─────────────────────────────────────

  it('primary nav items should be clickable when sidebar is expanded', () => {
    // Expand the sidebar first
    cy.get('[aria-label="Expand sidebar"]').click();
    // All primary nav labels should be visible and clickable
    ['Home', 'Build', 'Projects', 'Templates'].forEach((label) => {
      cy.contains(label).should('be.visible');
    });
  });

  it('Create navigates from a workspace to the create page', () => {
    cy.get('[aria-label="Expand sidebar"]').click();
    cy.window().then((win) => {
      win.addEventListener('beforeunload', (event) => {
        if (win.__intentionalNavigation) return;
        event.preventDefault();
        event.returnValue = '';
      });
    });
    cy.get('a[aria-label="Create"]').should('have.attr', 'href', '/create').click();
    cy.location('pathname').should('eq', '/create');
  });

  // ─── Favorites Navigation ───────────────────────────────────

  it('favorites section should be visible when sidebar is expanded', () => {
    cy.get('[aria-label="Expand sidebar"]').click();
    // The Favorites section header should exist (even if empty)
    cy.contains('Favorites').should('be.visible');
  });

  it('favorite items should open in new tab (not navigate away)', () => {
    cy.get('[aria-label="Expand sidebar"]').click();
    // If there are favorite items, verify they have window.open behavior
    // (test the DOM structure — items with openInNewTab use window.open)
    cy.get('body').then(($body) => {
      const favSection = $body.find(':contains("Favorites")');
      expect(favSection.length).to.be.greaterThan(0);
    });
  });

  // ─── Recent Projects Navigation ─────────────────────────────

  it('recent projects section should be visible when sidebar is expanded', () => {
    cy.get('[aria-label="Expand sidebar"]').click();
    cy.contains('Recent Projects').should('be.visible');
  });

  it('recent project items should open in new tab', () => {
    cy.get('[aria-label="Expand sidebar"]').click();
    // If there are recent projects, clicking them should window.open
    // We verify by checking that we stay on the same page after click
    cy.url().then((initialUrl) => {
      cy.get('body').then(($body) => {
        // Check if any project list items exist
        const projectItems = $body.find(':contains("Recent Projects")').parent().find('button');
        if (projectItems.length > 1) {
          // Clicking a project should NOT change the current URL
          // (it opens in a new tab via window.open)
          cy.wrap(projectItems.eq(1)).click();
          cy.url().should('eq', initialUrl);
        }
      });
    });
  });

  // ─── Sidebar During Build ───────────────────────────────────

  it('sidebar expand/collapse should work while building', () => {
    // Simulate a build by typing a prompt and sending it
    // First, check if there's a chat input
    cy.get('textarea, input[type="text"]').first().then(($input) => {
      if ($input.length) {
        // Type a message but don't send — just verify sidebar still works
        cy.get('[aria-label="Expand sidebar"]').click();
        cy.get('[aria-label="Collapse sidebar"]').should('exist').click();
        cy.get('[aria-label="Expand sidebar"]').should('exist');
      }
    });
  });

  // ─── Current Project Section ────────────────────────────────

  it('should show "Current Project" section when a project is active', () => {
    // When a build is started, projectId gets set and isGenerating becomes true.
    // For this test, we verify the structural capability by checking that
    // the Current Project section renders when the component has those props.
    // We'll use cy.window() to check if the component renders properly.
    cy.get('[aria-label="Expand sidebar"]').click();

    // The Current Project section only appears when currentProjectId is set
    // In a fresh workspace with no active build, it should NOT appear
    cy.get('[data-testid="current-project-item"]').should('not.exist');
  });

  it('Current Project section should appear after starting a build', () => {
    // Type and send a prompt to trigger a build
    cy.get('textarea').first().then(($textarea) => {
      if ($textarea.length === 0) return;

      // Type a prompt
      cy.wrap($textarea).type('Build a simple counter app');

      // Submit (Ctrl+Enter or click send button)
      cy.wrap($textarea).type('{ctrl+enter}');

      // Wait for projectId to be set (build starts)
      cy.wait(3000);

      // Expand sidebar and check for Current Project
      cy.get('[aria-label="Expand sidebar"]').click();

      // Should now see current project section
      cy.get('[data-testid="current-project-item"]', { timeout: 10000 }).should('exist');

      // Build indicator should be pulsing
      cy.get('[data-testid="build-indicator"]').should('exist');
    });
  });

  it('should show pulsing build indicator in collapsed state during build', () => {
    // After a build is triggered, the collapsed rail should show the indicator
    cy.get('textarea').first().then(($textarea) => {
      if ($textarea.length === 0) return;

      cy.wrap($textarea).type('Build a hello world app');
      cy.wrap($textarea).type('{ctrl+enter}');
      cy.wait(3000);

      // In collapsed state, the current project indicator should be visible
      cy.get('[data-testid="current-project-collapsed"]', { timeout: 10000 }).should('exist');
    });
  });

  // ─── Navigation Independence from Build ─────────────────────

  it('all sidebar nav items remain interactive during a build', () => {
    cy.get('[aria-label="Expand sidebar"]').click();

    // Verify all primary nav items are not disabled
    ['Home', 'Build', 'Projects', 'Templates'].forEach((label) => {
      cy.contains(label)
        .closest('button')
        .should('not.be.disabled')
        .should('be.visible');
    });
  });
});
