/// <reference types="cypress" />

/**
 * E2E tests for the Pricing Page (/pricing).
 *
 * Verifies tier card rendering, plan details, FAQ accordion,
 * model cost table, and accessibility.
 */

describe('Pricing Page', () => {
  beforeEach(() => {
    cy.visit('/pricing');
    cy.waitForHydration();
  });

  it('should load without crashing', () => {
    cy.assertNoCrash();
  });

  // ─── Pricing Tiers ─────────────────────────────────────

  it('should render all pricing tier cards', () => {
    cy.contains('$0').should('exist'); // Free tier
    cy.contains('$16').should('exist'); // Starter monthly
    cy.contains('$33').should('exist'); // Builder monthly
    cy.contains('$65').should('exist'); // Pro monthly
  });

  it('defaults to monthly and keeps annual as an explicit option', () => {
    cy.get('input[type="radio"][value="monthly"]').should('be.checked');
    cy.get('a[href="/checkout?plan=starter&cycle=monthly"]').should('exist');

    cy.contains('label', 'Annual').click();
    cy.get('input[type="radio"][value="annual"]').should('be.checked');
    cy.get('a[href="/checkout?plan=starter&cycle=annual"]').should('exist');
  });

  it('should highlight the Builder tier as popular', () => {
    cy.contains('Popular').should('exist');
  });

  it('each tier should have a CTA button', () => {
    // At least one subscribe/get started button
    cy.get('body').then(($body) => {
      const text = $body.text();
      const hasCta =
        text.includes('Get Started') ||
        text.includes('Subscribe') ||
        text.includes('Go Pro');
      expect(hasCta).to.be.true;
    });
  });

  // ─── How Billing Works ─────────────────────────────────

  it('should explain how billing works', () => {
    cy.contains('How billing works').should('exist');
  });

  // ─── Model Cost Table ──────────────────────────────────

  it('should render the model cost table', () => {
    cy.contains('Credits per typical build').scrollIntoView().should('be.visible');
    cy.get('table').should('exist');
  });

  it('does not advertise a promo code or fake founder scarcity', () => {
    cy.contains('Founder slots').should('not.exist');
    cy.contains('Copy promo code').should('not.exist');
    cy.contains('No promo code or annual commitment required.').should('exist');
  });

  // ─── FAQ ───────────────────────────────────────────────

  it('should render the questions section', () => {
    cy.contains('Straight answers').should('be.visible');
  });

  it('question items should be expandable', () => {
    cy.contains('button', 'How do projects, builds, and credits work?').scrollIntoView().click();
    cy.contains('A project is your app. Each request starts a build').should('be.visible');
    cy.assertNoCrash();
  });

  // ─── Accessibility ─────────────────────────────────────

  it('should pass WCAG 2.1 AA accessibility checks', () => {
    cy.checkAccessibility();
  });
});
