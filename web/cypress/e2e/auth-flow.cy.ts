/// <reference types="cypress" />

/**
 * E2E tests for Authentication Pages.
 *
 * Covers the shared /login entry for existing and new accounts, plus /sign-in.
 * Does NOT test actual OAuth flows (those require live providers).
 */

describe('Authentication Flow', () => {
  // ─── Login Page ─────────────────────────────────────────

  describe('/login', () => {
    beforeEach(() => {
      cy.visit('/login');
      cy.waitForHydration();
    });

    it('should load without crashing', () => {
      cy.assertNoCrash();
    });

    it('should render the sign-in heading', () => {
      cy.contains('Sign in').should('be.visible');
    });

    it('should render OAuth provider buttons', () => {
      cy.contains('button', 'Google').should('be.visible');
      cy.contains('button', 'GitHub').should('be.visible');
    });

    it('should render terms and conditions text', () => {
      cy.contains('a', 'Terms')
        .should('be.visible')
        .and('have.attr', 'href', '/terms');
    });

    it('should pass accessibility checks', () => {
      cy.checkAccessibility();
    });
  });

  // ─── Legacy Sign In Route ──────────────────────────────

  describe('/sign-in', () => {
    beforeEach(() => {
      cy.visit('/sign-in');
      cy.waitForHydration();
    });

    it('should load without crashing', () => {
      cy.assertNoCrash();
    });

    it('redirects to the canonical login page', () => {
      cy.location('pathname').should('eq', '/login');
      cy.contains('Sign in').should('be.visible');
    });

    it('preserves safe internal return paths', () => {
      cy.visit('/sign-in?redirect=%2Fsettings%2Fprofile');
      cy.location('pathname').should('eq', '/login');
      cy.location('search').should('eq', '?redirect=%2Fsettings%2Fprofile');
    });

    it('drops external return paths', () => {
      cy.visit('/sign-in?redirect=https%3A%2F%2Fexample.com');
      cy.location('pathname').should('eq', '/login');
      cy.location('search').should('eq', '');
    });

    it('should pass accessibility checks', () => {
      cy.checkAccessibility();
    });
  });

  // New accounts use the same OAuth entry, not a separate password signup page.

  describe('new account entry', () => {
    beforeEach(() => {
      cy.visit('/login');
      cy.waitForHydration();
    });

    it('should load without crashing', () => {
      cy.assertNoCrash();
      cy.contains('No account? One will be created automatically.').should('be.visible');
    });

    it('offers OAuth without a password signup form', () => {
      cy.get('input[type="email"], input[type="password"]').should('not.exist');
      cy.contains('button', 'Google').should('be.visible');
      cy.contains('button', 'GitHub').should('be.visible');
    });

    it('should pass accessibility checks', () => {
      cy.checkAccessibility();
    });
  });
});
