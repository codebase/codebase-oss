/// <reference types="cypress" />
import { installEmptyWorkspaceConvex } from '../support/emptyWorkspaceConvex';

/**
 * E2E tests for the Workspace Build Flow (/workspace, /workspace/[id]).
 *
 * Verifies desktop tools, the collapsed activity dock, and compact tools.
 * The default CI stack has no Convex deployment; queries use an empty account.
 */

describe('Workspace Build Flow', () => {
  beforeEach(() => {
    cy.visit('/workspace', { onBeforeLoad: installEmptyWorkspaceConvex });
    cy.waitForHydration();
    cy.get('.easy-prompt-bar textarea').should('be.visible');
  });

  // ─── Page Load ──────────────────────────────────────────

  it('should load without crashing', () => {
    cy.assertNoCrash();
  });

  // ─── Tab Bar ───────────────────────────────────────────

  it('should show desktop tools with activity collapsed by default', () => {
    cy.get('[data-testid="desktop-build-panel"]').should('be.visible');
    cy.get('[data-testid="advanced-drawer-toggle"]').should('not.exist');
    cy.contains('[role="tab"]', 'Files').should('be.visible');
    cy.contains('[role="tab"]', 'Logs').should('be.visible');
    cy.get('[aria-label="Expand activity"]').should('have.attr', 'aria-expanded', 'false');
    cy.get('.workspace-dock-content').should('not.be.visible');
  });

  it('tabs should be clickable without crashing', () => {
    cy.contains('[role="tab"]', 'Files').click().should('have.attr', 'aria-selected', 'true');
    cy.assertNoCrash();

    cy.contains('[role="tab"]', 'Logs').click().should('have.attr', 'aria-selected', 'true');
    cy.get('.workspace-dock-content').should('be.visible');
    cy.contains('[role="tab"]', 'Files').should('have.attr', 'aria-selected', 'true');
    cy.assertNoCrash();
  });

  it('should keep compact tools in the Advanced drawer on mobile', () => {
    cy.viewport(390, 844);
    cy.get('[data-testid="desktop-build-panel"]').should('not.exist');
    cy.get('.easy-prompt-bar textarea').should('be.visible');
    cy.get('[data-testid="advanced-drawer-toggle"]').click();
    cy.get('[role="dialog"]').should('be.visible').within(() => {
      cy.contains('[role="tab"]', 'Files').click().should('have.attr', 'aria-selected', 'true');
      cy.contains('No files').should('be.visible');
      cy.contains('[role="tab"]', 'Logs').click().should('have.attr', 'aria-selected', 'true');
    });
    cy.assertNoCrash();
  });

  it('should open choices from the left Build icon without a separate caret', () => {
    cy.get('button[aria-haspopup="menu"][aria-label="Build"]').click();
    cy.contains('[role="menuitem"]', 'New build').should('be.visible');
    cy.contains('[role="menuitem"]', 'My projects').should('be.visible');
    cy.get('[aria-label="Build options"]').should('not.exist');
  });

  // ─── Chat Input ────────────────────────────────────────

  it('should have a chat input area', () => {
    cy.get('.easy-prompt-bar textarea').should('be.visible').and('not.be.disabled');
  });

  it('chat input should accept text', () => {
    cy.get('.easy-prompt-bar textarea').setNativeValue('Hello world');
    cy.get('.easy-prompt-bar textarea').should('have.value', 'Hello world');
  });

  // ─── Sidebar Integration ───────────────────────────────

  it('should have sidebar expand/collapse button', () => {
    cy.get(
      '[aria-label="Expand sidebar"], [aria-label="Collapse sidebar"]'
    ).should('exist');
  });

  // ─── Files Tab ─────────────────────────────────────────

  it('Files tab should show file tree or empty state', () => {
    cy.contains('[role="tab"]', 'Files').click();
    cy.contains('No files').should('be.visible');
    cy.assertNoCrash();
    // Should not crash — may show empty file tree or "no files"
  });

  // ─── Workspace with ID Route ───────────────────────────

  it('/workspace should render the workspace page', () => {
    // The workspace page uses dynamic import with ssr: false
    // Just verify it loads and renders something interactive
    cy.get('body').should('not.be.empty');
    cy.assertNoCrash();
  });

  // ─── Backend Status Banner ─────────────────────────────

  it('should show or hide backend status banner based on connection', () => {
    // The BackendStatusBanner appears when WebSocket is disconnected.
    // In test environment, it may or may not show — just verify no crash.
    cy.assertNoCrash();
  });

  // ─── Accessibility ─────────────────────────────────────

  it('should pass WCAG 2.1 AA accessibility checks', () => {
    cy.checkAccessibility();
    cy.contains('[role="tab"]', 'Logs').click();
    cy.get('.workspace-dock-content').should('be.visible');
    cy.checkAccessibility();
  });
});
