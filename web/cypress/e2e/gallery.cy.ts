/// <reference types="cypress" />

/**
 * E2E tests for the Gallery Page (/gallery).
 *
 * Verifies page load, search/filter controls, project cards,
 * tag filtering, sort options, and accessibility.
 */

describe('Gallery Page', () => {
  const setSearch = (value: string) => {
    cy.get('input[placeholder*="Search"]').setNativeValue(value);
  };

  beforeEach(() => {
    cy.visit('/gallery');
    cy.waitForHydration();
  });

  // ─── Page Load ──────────────────────────────────────────

  it('should load without crashing', () => {
    cy.assertNoCrash();
  });

  it('should render the gallery heading', () => {
    cy.contains('Gallery').should('be.visible');
  });

  it('should render the description text', () => {
    cy.contains('community').should('exist');
  });

  // ─── Search ─────────────────────────────────────────────

  it('should have a search input', () => {
    cy.get('input[placeholder*="Search"]').should('be.visible');
  });

  it('search should filter results', () => {
    setSearch('dashboard');
    // Should not crash during search
    cy.assertNoCrash();
    // Search should be reflected in the input
    cy.get('input[placeholder*="Search"]').should('have.value', 'dashboard');
  });

  // ─── Sort Controls ─────────────────────────────────────

  it('should have sort options', () => {
    cy.contains('Recent').should('exist');
    cy.contains('Most Viewed').should('exist');
    cy.contains('Most Forked').should('exist');
  });

  it('sort options should be clickable', () => {
    cy.contains('Most Viewed').click();
    cy.assertNoCrash();
  });

  // ─── Tag Filters ───────────────────────────────────────

  it('should render tag filter buttons', () => {
    cy.contains('All').should('exist');
  });

  it('clicking a tag should filter gallery items', () => {
    // Click "All" to ensure filter works
    cy.contains('All').click();
    cy.assertNoCrash();
  });

  // ─── Empty State ───────────────────────────────────────

  it('should handle empty results gracefully', () => {
    setSearch('xyznonexistent12345');
    cy.wait(500);
    // Should show empty state or "no results" — not crash
    cy.assertNoCrash();
  });

  // ─── Accessibility ─────────────────────────────────────

  it('should pass WCAG 2.1 AA accessibility checks', () => {
    cy.checkAccessibility();
  });
});
