/// <reference types="cypress" />

// ─── Accessibility (axe-core) ──────────────────────────────
// Gate 18: All pages must pass WCAG 2.1 AA critical/serious checks
import 'cypress-axe';

// ─── Custom Commands ───────────────────────────────────────

/**
 * Wait for Next.js page hydration by checking for interactive elements.
 */
Cypress.Commands.add('waitForHydration', (timeout = 15000) => {
  cy.get('body', { timeout }).should('not.be.empty');
  cy.document().its('readyState').should('eq', 'complete');
  cy.get('html', { timeout }).should('have.attr', 'data-hydrated', 'true');
});

/**
 * Run axe accessibility checks with WCAG 2.1 AA severity filter.
 * Only critical and serious violations block the gate.
 */
Cypress.Commands.add('checkAccessibility', (context?: string) => {
  // Axe should inspect the final visual state, not a transient low-opacity
  // frame from an entrance animation. This mirrors reduced-motion behavior.
  cy.document().then((document) => {
    if (document.getElementById('cypress-a11y-reduced-motion')) return;
    const style = document.createElement('style');
    style.id = 'cypress-a11y-reduced-motion';
    style.textContent = `
      [data-animated-content] {
        opacity: 1 !important;
        transform: none !important;
        filter: none !important;
        transition: none !important;
      }
    `;
    document.head.appendChild(style);
  });
  cy.injectAxe();
  cy.checkA11y(context ?? { exclude: [['[data-a11y-preview="true"]']] }, {
    includedImpacts: ['critical', 'serious'],
  }, (violations) => {
    violations.forEach((violation) => {
      cy.task('log', {
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        nodes: violation.nodes.map((node) => ({
          target: node.target,
          html: node.html,
          failureSummary: node.failureSummary,
        })),
      });
    });
  });
});

/**
 * Update React-controlled text fields without relying on Cypress's simulated
 * KeyboardEvent implementation, which is broken in the bundled Electron 118.
 */
Cypress.Commands.add(
  'setNativeValue',
  { prevSubject: 'element' },
  (subject, value: string) => {
    const element = subject[0] as HTMLInputElement | HTMLTextAreaElement;
    const elementWindow = element.ownerDocument.defaultView;
    if (!elementWindow) throw new Error('Unable to find the element window');

    const prototype = element instanceof elementWindow.HTMLTextAreaElement
      ? elementWindow.HTMLTextAreaElement.prototype
      : elementWindow.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;

    if (!setter) throw new Error('Unable to find the native value setter');
    setter.call(element, value);
    element.dispatchEvent(new elementWindow.Event('input', { bubbles: true }));
    element.dispatchEvent(new elementWindow.Event('change', { bubbles: true }));
    return subject;
  }
);

/**
 * Assert that a page loads without crashing (no error boundaries triggered).
 */
Cypress.Commands.add('assertNoCrash', () => {
  cy.get('body').then(($body) => {
    const body = $body[0].cloneNode(true) as HTMLElement;
    body.querySelectorAll('script, style, noscript, [hidden]').forEach((node) => node.remove());
    const renderedText = body.textContent ?? '';
    expect(renderedText).not.to.contain('Something went wrong');
    expect(renderedText).not.to.contain('Application error');
    expect(renderedText).not.to.contain('Unhandled Runtime Error');
  });
});

// ─── Global Hooks ──────────────────────────────────────────

// Prevent Cypress from failing on uncaught exceptions from the app
Cypress.on('uncaught:exception', (_err) => {
  // Return false to prevent the error from failing the test.
  // Next.js hydration mismatches and Convex connection errors
  // should not crash E2E tests.
  return false;
});

// ─── Type Declarations ─────────────────────────────────────

declare global {
  namespace Cypress {
    interface Chainable {
      waitForHydration(timeout?: number): Chainable<void>;
      checkAccessibility(context?: string): Chainable<void>;
      assertNoCrash(): Chainable<void>;
      setNativeValue(value: string): Chainable<JQuery<HTMLElement>>;
    }
  }
}
