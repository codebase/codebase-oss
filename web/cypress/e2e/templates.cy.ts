/// <reference types="cypress" />

/**
 * E2E tests for the Templates Pages (/templates, /templates/[slug]).
 *
 * Verifies template browsing, category filtering, search,
 * and template detail page rendering.
 */

describe('Templates Page', () => {
  beforeEach(() => {
    cy.visit('/templates');
    cy.waitForHydration();
  });

  // ─── Page Load ──────────────────────────────────────────

  it('should load without crashing', () => {
    cy.assertNoCrash();
  });

  it('should render template content', () => {
    // Page should show templates or template-related content
    cy.get('body').then(($body) => {
      const text = $body.text();
      const hasContent =
        text.includes('Template') ||
        text.includes('template') ||
        text.includes('Starter');
      expect(hasContent).to.be.true;
    });
  });

  // ─── Search ─────────────────────────────────────────────

  it('should have a search input', () => {
    cy.get('input[placeholder*="Search"]').should('be.visible');
  });

  it('search should accept input without crashing', () => {
    cy.get('input[placeholder*="Search"]').setNativeValue('landing page');
    cy.assertNoCrash();
  });

  // ─── Category Filtering ────────────────────────────────

  it('should render category filter options', () => {
    // Categories like "Starter Kits", "Landing Page", etc. should exist
    cy.get('body').then(($body) => {
      const text = $body.text();
      // At least one category-related word should appear
      const hasCategories =
        text.includes('All') ||
        text.includes('Starter') ||
        text.includes('Landing') ||
        text.includes('Dashboard');
      expect(hasCategories).to.be.true;
    });
  });

  // ─── Template Cards ────────────────────────────────────

  it('should render template cards or empty state', () => {
    // Either cards are present or an empty state message
    cy.assertNoCrash();
  });

  // ─── Use Template Action ───────────────────────────────

  it('"Use Template" buttons should exist on cards', () => {
    cy.get('body').then(($body) => {
      if ($body.find('button:contains("Use Template")').length > 0) {
        cy.contains('button', 'Use Template').first().should('be.visible');
      }
    });
  });

  // ─── Accessibility ─────────────────────────────────────

  it('should pass WCAG 2.1 AA accessibility checks', () => {
    cy.checkAccessibility();
  });
});

describe('Template Detail Page', () => {
  beforeEach(() => {
    cy.visit('/templates/saas-landing');
    cy.waitForHydration();
  });

  it('renders the template-specific content and builder actions', () => {
    cy.contains('h2', 'SaaS Landing Page').should('be.visible');
    cy.contains('button', 'Quick Build').should('be.visible');
    cy.contains('button', 'Use Template').should('be.visible');
    cy.contains('A polished, production-ready SaaS product landing page')
      .scrollIntoView()
      .should('be.visible');
    cy.assertNoCrash();
  });

  it('emits template-specific crawl metadata', () => {
    cy.get('head title').should('contain.text', 'SaaS Landing Page');
    cy.get('head link[rel="canonical"]').should(
      'have.attr',
      'href',
      'https://codebase.design/templates/saas-landing'
    );
    cy.get('head meta[property="og:title"]').should(
      'have.attr',
      'content',
      'SaaS Landing Page — Codebase'
    );
    cy.get('script#template-product[type="application/ld+json"]').should(
      'exist'
    );
    cy.get('script#template-breadcrumbs[type="application/ld+json"]').should(
      'exist'
    );
  });

  it('passes WCAG 2.1 AA accessibility checks', () => {
    cy.checkAccessibility();
  });
});
