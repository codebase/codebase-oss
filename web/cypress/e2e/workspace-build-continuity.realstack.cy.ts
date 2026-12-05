/// <reference types="cypress" />

const describeRealStack = Cypress.env('realStack') === true ? describe : describe.skip;

describeRealStack('anonymous workspace build continuity', { retries: 0 }, () => {
  it('keeps one live build attached across navigation away and back', () => {
    cy.viewport(1280, 800);
    cy.visit('/workspace', {
      onBeforeLoad(win) {
        win.localStorage.clear();
      },
    });

    cy.location('pathname', { timeout: 20_000 })
      .should('match', /^\/workspace\/[0-9a-f-]+$/)
      .then((workspacePath) => {
        const workspaceId = workspacePath.split('/').pop();
        expect(workspaceId).to.be.a('string').and.not.be.empty;

        cy.get('.easy-mode-root textarea:visible', { timeout: 20_000 })
          .first()
          .type('Build a polished responsive project dashboard with sample data and three views.');
        cy.get('button[aria-label="Create"]').click();

        cy.window().then((win) => {
          const sessionId = win.localStorage.getItem(`codebase_projectSession_${workspaceId}`);
          expect(sessionId, 'session cached before navigation').to.be.a('string').and.not.be.empty;
        });
        cy.contains('button', 'Stop build', { timeout: 20_000 }).should('be.visible');

        cy.visit('/pricing');
        cy.visit(workspacePath);
        cy.contains('button', 'Stop build', { timeout: 20_000 }).should('be.visible');

        cy.visit('/pricing');
        cy.visit(workspacePath);
        cy.contains('button', 'Stop build', { timeout: 20_000 })
          .should('be.visible')
          .click();
      });
  });
});
