/// <reference types="cypress" />

const devSettingsBypass = Cypress.env('devSettingsBypass') === true;

describe('Settings Routes', () => {
  if (!devSettingsBypass) {
    it('redirects unauthenticated users to login with a return path', () => {
      cy.visit('/settings', { failOnStatusCode: false });
      cy.waitForHydration();

      cy.location('pathname').should('eq', '/login');
      cy.location('search').should('include', 'redirect=%2Fsettings');
      cy.contains('Sign in').should('be.visible');
      cy.contains('button', 'Continue In Dev Mode').should('not.exist');
      cy.assertNoCrash();
    });

    return;
  }

  it('redirects /settings to the profile tab in dev bypass mode', () => {
    cy.visit('/settings', { failOnStatusCode: false });
    cy.waitForHydration();

    cy.location('pathname').should('eq', '/settings/profile');
    cy.contains('Development bypass mode').should('be.visible');
    cy.contains('Profile').should('be.visible');
    cy.contains('Development').should('be.visible');
    cy.contains('Billing').should('be.visible');
    cy.contains('Security').should('be.visible');
    cy.contains('button', 'Save profile').should('be.disabled');
    cy.assertNoCrash();
  });

  it('exposes a dev bypass action on sign-in for settings redirects', () => {
    cy.visit('/sign-in?redirect=%2Fsettings%2Fprofile', { failOnStatusCode: false });
    cy.waitForHydration();

    cy.contains('Development bypass active').should('be.visible');
    cy.contains('button', 'Continue In Dev Mode').click();
    cy.location('pathname').should('eq', '/settings/profile');
    cy.contains('Development bypass mode').should('be.visible');
  });

  it('renders each settings tab in read-only dev preview mode', () => {
    const tabs = [
      {
        path: '/settings/profile',
        heading: 'Profile',
        content: 'Account information',
      },
      {
        path: '/settings/development',
        heading: 'Development',
        content: 'Model defaults',
      },
      {
        path: '/settings/billing',
        heading: 'Billing',
        content: 'Current plan',
      },
      {
        path: '/settings/security',
        heading: 'Security',
        content: 'Current authentication state',
      },
    ];

    tabs.forEach(({ path, heading, content }) => {
      cy.visit(path, { failOnStatusCode: false });
      cy.waitForHydration();
      cy.location('pathname').should('eq', path);
      cy.contains('Development bypass mode').should('be.visible');
      cy.contains(heading).should('be.visible');
      cy.contains(content).should('be.visible');
      cy.assertNoCrash();
    });
  });

  it('passes accessibility checks for the dev bypass profile tab', () => {
    cy.visit('/settings/profile', { failOnStatusCode: false });
    cy.waitForHydration();
    cy.checkAccessibility();
  });

  // ─── Interaction coverage ─────────────────────────────────────

  it('navigates between tabs via the SettingsTabNav links', () => {
    cy.visit('/settings/profile', { failOnStatusCode: false });
    cy.waitForHydration();

    const ordered: Array<[string, string]> = [
      ['Development', '/settings/development'],
      ['Billing', '/settings/billing'],
      ['Security', '/settings/security'],
      ['Profile', '/settings/profile'],
    ];

    ordered.forEach(([label, path]) => {
      // SettingsTabNav renders each tab inside an UnstyledButton (rendered as
      // an <a>). Match the label and scope the click to the nav.
      cy.get('a[href="' + path + '"]').first().click();
      cy.location('pathname').should('eq', path);
      cy.contains(label).should('be.visible');
      cy.contains('Development bypass mode').should('be.visible');
      cy.assertNoCrash();
    });
  });

  it('rejects blank display names and disables Save in dev bypass', () => {
    cy.visit('/settings/profile', { failOnStatusCode: false });
    cy.waitForHydration();

    // Dev bypass seeds "Development User"; clear it and confirm validation.
    cy.contains('label', 'Display name')
      .parent()
      .find('input')
      .clear();

    cy.contains('Display name is required.').should('be.visible');
    cy.contains('button', 'Save profile').should('be.disabled');
  });

  it('flags invalid avatar URLs as the user types', () => {
    cy.visit('/settings/profile', { failOnStatusCode: false });
    cy.waitForHydration();

    cy.contains('label', 'Avatar URL')
      .parent()
      .find('input')
      .clear()
      .type('not-a-real-url');

    cy.contains('Avatar URL must be a valid URL.').should('be.visible');
    cy.contains('button', 'Save profile').should('be.disabled');

    cy.contains('label', 'Avatar URL')
      .parent()
      .find('input')
      .clear()
      .type('https://example.com/a.png');

    cy.contains('Avatar URL must be a valid URL.').should('not.exist');
  });

  it('keeps preference inputs interactive even when Save is blocked', () => {
    cy.visit('/settings/development', { failOnStatusCode: false });
    cy.waitForHydration();

    // The "Default to collapsed sidebar" Switch should toggle state locally
    // even in dev bypass (save is disabled, but inputs remain usable).
    cy.contains('label', 'Default to collapsed sidebar')
      .parent()
      .find('input[type="checkbox"]')
      .as('sidebarSwitch');

    cy.get('@sidebarSwitch').then(($el) => {
      const before = ($el[0] as HTMLInputElement).checked;
      cy.get('@sidebarSwitch').click({ force: true });
      cy.get('@sidebarSwitch').should(($after) => {
        expect(($after[0] as HTMLInputElement).checked).to.equal(!before);
      });
    });

    cy.contains('button', 'Save defaults').should('be.disabled');
    cy.assertNoCrash();
  });

  it('renders billing summary cards driven by accountSettings payload', () => {
    cy.visit('/settings/billing', { failOnStatusCode: false });
    cy.waitForHydration();

    // The dev-bypass billing payload names the plan "Development Preview".
    cy.contains('Plan').should('be.visible');
    cy.contains('Development Preview').should('be.visible');
    cy.contains('Credits').should('be.visible');
    cy.contains('Any-model turns').should('be.visible');
    cy.contains('Cheap turns').should('be.visible');
    cy.contains('button', 'View pricing')
      .should('have.attr', 'href', '/pricing');
    cy.assertNoCrash();
  });

  it('surfaces connected providers and roadmap alert on security tab', () => {
    cy.visit('/settings/security', { failOnStatusCode: false });
    cy.waitForHydration();

    cy.contains('label', 'Auth method')
      .parent()
      .find('input')
      .should('have.value', 'Development bypass');

    cy.contains('Security roadmap').should('be.visible');
    cy.assertNoCrash();
  });

  it('returns 404 for unknown settings tabs without crashing', () => {
    cy.visit('/settings/does-not-exist', { failOnStatusCode: false });
    // The [tab] route calls notFound() — Next renders the 404 page.
    cy.contains(/404|This page could not be found|Not Found/i).should('be.visible');
  });
});
