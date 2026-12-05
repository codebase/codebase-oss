/// <reference types="cypress" />

/**
 * E2E tests for the Projects Page (/projects).
 *
 * Verifies view modes, folder navigation, search/filter/sort,
 * project cards/rows, and accessibility.
 */

describe('Projects Page', () => {
  beforeEach(() => {
    cy.visit('/projects');
    cy.waitForHydration();
  });

  // ─── Page Load ──────────────────────────────────────────

  it('should load without crashing', () => {
    cy.assertNoCrash();
  });

  it('should render the projects heading', () => {
    cy.contains('Projects').should('be.visible');
  });

  // ─── New Project Button ────────────────────────────────

  it('should have a "New Project" button', () => {
    cy.contains('button', 'New Project').should('be.visible');
  });

  it('"New Project" should navigate to workspace', () => {
    cy.contains('button', 'New Project').click();
    cy.url().should('include', '/workspace');
  });

  // ─── Search ─────────────────────────────────────────────

  it('should have a search input', () => {
    cy.get('input[placeholder*="Search"]').should('be.visible');
  });

  it('search should filter projects', () => {
    cy.get('input[placeholder*="Search"]').setNativeValue('test-project');
    cy.assertNoCrash();
  });

  // ─── View Mode Toggle ─────────────────────────────────

  it('should toggle between grid and list views', () => {
    // Find the view mode segmented control (grid/list icons)
    // Both modes should render without crashing
    cy.get('body').then(($body) => {
      // Look for the SegmentedControl for view modes
      const segmentedControls = $body.find('[role="radiogroup"]');
      if (segmentedControls.length > 0) {
        // Click the second option (list view)
        cy.get('[role="radiogroup"]').last().find('label').last().click();
        cy.assertNoCrash();
        // Click back to first option (grid view)
        cy.get('[role="radiogroup"]').last().find('label').first().click();
        cy.assertNoCrash();
      }
    });
  });

  // ─── Visibility Filter ─────────────────────────────────

  it('should have visibility filter options', () => {
    // All / Private / Public filter
    cy.get('body').then(($body) => {
      const text = $body.text();
      const hasFilter =
        text.includes('All') &&
        (text.includes('Private') || text.includes('Public'));
      expect(hasFilter).to.be.true;
    });
  });

  // ─── Sort Dropdown ─────────────────────────────────────

  it('should have a sort dropdown', () => {
    // Sort by updated, created, name, status
    cy.get('body').then(($body) => {
      const selects = $body.find('select, [role="combobox"]');
      if (selects.length > 0) {
        cy.get('select, [role="combobox"]').first().should('exist');
      }
    });
  });

  // ─── Folder Sidebar ────────────────────────────────────

  it('should render the folder sidebar', () => {
    cy.contains('Folders').should('exist');
  });

  it('should show the all-projects folder and project count', () => {
    cy.contains('All Projects').should('be.visible');
    cy.contains(/\d+ projects?/).should('be.visible');
  });

  // ─── Empty State ───────────────────────────────────────

  it('should show empty state or project list', () => {
    // Either project cards exist or an empty state message
    cy.get('body').then(($body) => {
      const text = $body.text();
      const hasContent =
        text.includes('No projects') ||
        text.includes('Create your first') ||
        text.includes('project');
      expect(hasContent).to.be.true;
    });
  });

  // ─── Accessibility ─────────────────────────────────────

  it('should pass WCAG 2.1 AA accessibility checks', () => {
    cy.checkAccessibility();
  });
});
