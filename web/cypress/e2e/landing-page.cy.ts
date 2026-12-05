/// <reference types="cypress" />

/**
 * E2E tests for the Landing Page (/).
 *
 * Verifies that all major sections render, CTAs are clickable,
 * navigation works, and accessibility passes WCAG 2.1 AA.
 */

describe('Landing Page', () => {
  beforeEach(() => {
    cy.visit('/');
    cy.waitForHydration();
  });

  // ─── Page Load ──────────────────────────────────────────

  it('should load without crashing', () => {
    cy.assertNoCrash();
  });

  // ─── Hero Section ───────────────────────────────────────

  it('should render the hero section with heading and Create composer', () => {
    cy.get('h1').should('be.visible');
    cy.get('h1').should('contain.text', 'Build');
    cy.get('h1').should('contain.text', 'Own every line.');
    cy.get('[data-testid="hero-create-composer"]').should('be.visible');
    cy.get('[data-testid="hero-create-composer"] textarea[aria-label="Describe the app you want to build"]').should('be.visible');
  });

  it('hero composer should kick off Create in the workspace', () => {
    cy.get('[data-testid="hero-create-composer"] textarea[aria-label="Describe the app you want to build"]')
      .setNativeValue('A focused launch checklist for a small product team');
    cy.get('[data-testid="hero-create-composer-submit"]').click();
    // Desktop Create hands off into the full workspace with a saved draft
    // (32f7bf7b); Easy Mode is the touch default, not the desktop one.
    cy.url().should('match', /\/workspace\/[0-9a-f-]+\?create=1&draft=[0-9a-f-]+/);
  });

  // ─── Features Section ──────────────────────────────────

  it('should render the "How it works" steps', () => {
    cy.get('body').should('contain.text', 'How it works');
    cy.get('body').should('contain.text', 'Describe it');
    cy.get('body').should('contain.text', 'Watch it build');
    cy.get('body').should('contain.text', 'Iterate and ship');
  });

  it('should render the feature cards', () => {
    cy.get('body').should('contain.text', 'Features');
    cy.get('body').should('contain.text', 'Open-weight models');
    cy.get('body').should('contain.text', 'Live preview');
  });

  it('should render the comparison section', () => {
    cy.contains('Built different').scrollIntoView();
    cy.contains('Built different').should('be.visible');
  });

  // ─── Social Proof Sections ─────────────────────────────

  it('should render the logo cloud with supported models', () => {
    // LogoCloud section shows supported AI models
    cy.get('body').then(($body) => {
      const text = $body.text();
      // At least some model names should appear
      const hasModels = ['OpenAI', 'Anthropic', 'DeepSeek', 'Qwen'].some(
        (m) => text.includes(m)
      );
      expect(hasModels).to.be.true;
    });
  });

  it('should render the tech stack section', () => {
    cy.contains('React').should('exist');
    cy.contains('TypeScript').should('exist');
    cy.contains('Next.js').should('exist');
  });

  it('should render testimonials', () => {
    cy.get('body').should('contain.text', 'Community');
  });

  // ─── CTA Section ───────────────────────────────────────

  it('should render the bottom CTA section', () => {
    cy.get('body').should('contain.text', 'Ready to build');
    cy.get('body').should('contain.text', 'See Plans');
  });

  // ─── Navigation ────────────────────────────────────────

  it('should have working navigation links', () => {
    cy.get('a[href="/pricing"]').should('exist');
    cy.get('a[href="/gallery"]').should('exist');
    cy.get('a[href="/downloads"]').should('exist');
  });

  // ─── Accessibility ─────────────────────────────────────

  it('should pass WCAG 2.1 AA accessibility checks', () => {
    cy.checkAccessibility();
  });
});
