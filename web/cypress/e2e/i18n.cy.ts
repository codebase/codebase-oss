/// <reference types="cypress" />

/**
 * Smoke coverage for routes that mount NextIntlClientProvider-bound
 * client components. Regression target: ref:LOC-mot1mykp-1032rh —
 * /settings/profile threw `context from NextIntlClientProvider was
 * not found` because the production bundle dropped locale JSON loaded
 * via a dynamic-template import.
 *
 * Each test follows the same shape:
 *   - Visit the route.
 *   - Assert no crash (the root error boundary did not trigger).
 *   - Assert the i18n-driven element is in the DOM with English copy.
 */
const devSettingsBypass = Cypress.env('devSettingsBypass') === true;

describe('i18n runtime smoke', () => {
  it('renders the language switcher on /settings/profile without a missing-context crash', function () {
    if (!devSettingsBypass) {
      this.skip();
    }
    cy.visit('/settings/profile', { failOnStatusCode: false });
    cy.waitForHydration();
    cy.assertNoCrash();
    // Static aria-label sourced from messages/en.json — confirms the
    // useTranslations hook resolved successfully.
    cy.get('input[aria-label="Display language"]').should('be.visible');
  });

  it('does not surface the missing-context error string anywhere on /settings/profile', function () {
    if (!devSettingsBypass) {
      this.skip();
    }
    cy.visit('/settings/profile', { failOnStatusCode: false });
    cy.waitForHydration();
    cy.get('body').should(
      'not.contain.text',
      'context from `NextIntlClientProvider` was not found',
    );
    cy.get('body').should(
      'not.contain.text',
      "context from 'NextIntlClientProvider' was not found",
    );
  });
});
