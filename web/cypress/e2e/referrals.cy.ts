/**
 * E2E: Referral settings tab and code generation.
 *
 * Prerequisites:
 *   - Frontend on http://localhost:3000
 *   - Backend on http://localhost:3001 with AFFILIATE_ENABLED=true
 *   - NEXT_PUBLIC_DEV_SETTINGS_BYPASS=true
 */

const BACKEND = Cypress.env('BACKEND_URL') || 'http://localhost:3001';
const VALID_STATUSES = [200, 400, 401, 429, 500];
const affiliateDescribe = Cypress.env('affiliateEnabled') ? describe : describe.skip;

affiliateDescribe('Referrals — settings tab UI', () => {
  beforeEach(() => {
    cy.visit('/settings/referrals');
    cy.waitForHydration();
  });

  it('renders heading and referral program section', () => {
    cy.contains('Referrals').should('be.visible');
    cy.contains('Referral Program').should('be.visible');
    cy.contains('Generate your referral code').should('be.visible');
    cy.get('input[placeholder="yourname-12345"]').should('exist');
    cy.contains('Auto-generate').should('be.visible');
  });

  it('shows funnel stats, tier progress, activity chart, and recent events', () => {
    // Labels are "Clicks" etc. with CSS text-transform: uppercase
    cy.contains('Clicks').scrollIntoView().should('be.visible');
    cy.contains('Signups').should('be.visible');
    cy.contains('Conversions').should('be.visible');
    cy.contains('Hosting').should('be.visible');
    cy.contains('Tier progress').scrollIntoView().should('be.visible');
    cy.contains('0 conversions').should('exist');
    cy.contains('Max tier reached').should('not.exist');
    cy.contains('Referral activity (60 days)').scrollIntoView().should('be.visible');
    cy.contains('Recent activity').scrollIntoView().should('be.visible');
  });
});

affiliateDescribe('Referrals — API smoke tests', () => {
  it('config, stats, and code endpoints are reachable (not 404)', () => {
    cy.request({ url: `${BACKEND}/api/referrals/config`, failOnStatusCode: false })
      .its('status').should('be.oneOf', VALID_STATUSES);

    cy.request({
      url: `${BACKEND}/api/referrals/me?userId=dev-settings-bypass`,
      failOnStatusCode: false,
    }).its('status').should('be.oneOf', VALID_STATUSES);

    cy.request({
      method: 'POST',
      url: `${BACKEND}/api/referrals/me/code?userId=dev-settings-bypass`,
      headers: { 'Content-Type': 'application/json' },
      body: {},
      failOnStatusCode: false,
    }).its('status').should('be.oneOf', VALID_STATUSES);
  });
});

affiliateDescribe('Referrals — input validation and code generation', () => {
  beforeEach(() => {
    cy.visit('/settings/referrals');
    cy.waitForHydration();
  });

  it('strips invalid characters and lowercases input', () => {
    cy.get('input[placeholder="yourname-12345"]')
      .clear()
      .type('My-Custom_CODE!@#123')
      .should('have.value', 'my-customcode123');
  });

  it('accepts valid hyphenated codes', () => {
    cy.get('input[placeholder="yourname-12345"]')
      .clear()
      .type('cool-ref-2026')
      .should('have.value', 'cool-ref-2026');
  });

  it('Auto-generate fires a POST to the backend', () => {
    cy.intercept('POST', '**/api/referrals/me/code*').as('genCode');
    cy.get('input[placeholder="yourname-12345"]').clear();
    cy.contains('Auto-generate').click();
    cy.wait('@genCode', { timeout: 15000 }).its('response.statusCode').should('be.a', 'number');
  });
});
