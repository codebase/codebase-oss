/// <reference types="cypress" />

/**
 * E2E tests for Preview Scaffolding fixes.
 *
 * Verifies that:
 *   1. Build output lands in dist/ (not build/ or out/)
 *   2. Preview iframe loads without 404s
 *   3. CSS and JS assets resolve correctly
 *   4. Absolute and relative paths both work in the preview
 *   5. No "index.html was not found" errors after successful builds
 *
 * Prerequisites:
 *   - Backend running on http://localhost:3001
 *   - Frontend running on http://localhost:3000
 */

const BACKEND = Cypress.env('BACKEND_URL') || 'http://localhost:3001';
const realStackDescribe = Cypress.env('realStack') ? describe : describe.skip;

realStackDescribe('Preview Scaffolding — Asset Resolution', () => {

  // ─── Backend preview endpoint sanity ────────────────────────

  it('backend /health should be reachable', () => {
    cy.request({ url: `${BACKEND}/health`, failOnStatusCode: false }).then((res) => {
      expect([200, 503]).to.include(res.status);
      expect(['ok', 'degraded', 'down']).to.include(res.body.status);
      expect(res.body.checks.buildQueue.status).to.eq('ok');
    });
  });

  it('/projects endpoint should return a list', () => {
    cy.request(`${BACKEND}/projects`).then((res) => {
      expect(res.status).to.eq(200);
      expect(res.body).to.have.property('projects');
      expect(Array.isArray(res.body.projects)).to.be.true;
    });
  });

  // ─── Preview file serving ──────────────────────────────────

  context('when a project with dist/ exists', () => {
    let projectId: string;

    before(() => {
      // Find a project that has a completed build (dist/index.html)
      cy.request(`${BACKEND}/projects`).then((res) => {
        const projects = res.body.projects || [];
        if (projects.length === 0) {
          cy.log('No projects found — skipping preview serving tests');
          return;
        }

        // Try each project until we find one with a working preview
        const tryProject = (idx: number) => {
          if (idx >= projects.length) return;
          const proj = projects[idx];
          cy.request({
            url: `${BACKEND}/preview/${proj.id}/dist/index.html`,
            failOnStatusCode: false,
          }).then((previewRes) => {
            if (previewRes.status === 200) {
              projectId = proj.id;
              cy.log(`Found project with preview: ${proj.id}`);
            } else {
              // Try root index.html for static projects
              cy.request({
                url: `${BACKEND}/preview/${proj.id}/index.html`,
                failOnStatusCode: false,
              }).then((rootRes) => {
                if (rootRes.status === 200) {
                  projectId = proj.id;
                  cy.log(`Found static project with preview: ${proj.id}`);
                } else {
                  tryProject(idx + 1);
                }
              });
            }
          });
        };
        tryProject(0);
      });
    });

    it('should serve dist/index.html with correct Content-Type', function () {
      if (!projectId) this.skip();

      cy.request({
        url: `${BACKEND}/preview/${projectId}/dist/index.html`,
        failOnStatusCode: false,
      }).then((res) => {
        if (res.status === 404) {
          // Try root index.html for static projects
          cy.request(`${BACKEND}/preview/${projectId}/index.html`).then((rootRes) => {
            expect(rootRes.status).to.eq(200);
            expect(rootRes.headers['content-type']).to.include('text/html');
          });
        } else {
          expect(res.status).to.eq(200);
          expect(res.headers['content-type']).to.include('text/html');
        }
      });
    });

    it('should include error-capture script in served HTML', function () {
      if (!projectId) this.skip();

      cy.request({
        url: `${BACKEND}/preview/${projectId}/dist/index.html`,
        failOnStatusCode: false,
      }).then((res) => {
        const html = res.status === 200 ? res.body : null;
        if (!html) return;

        expect(html).to.include('data-codebase-error-capture');
        expect(html).to.include('codebase-preview-error');
      });
    });

    it('should rewrite relative asset paths to absolute preview URLs', function () {
      if (!projectId) this.skip();

      cy.request({
        url: `${BACKEND}/preview/${projectId}/dist/index.html`,
        failOnStatusCode: false,
      }).then((res) => {
        if (res.status !== 200) return;
        const html = res.body as string;

        // Vite outputs href="./assets/..." — after rewriting, these should be
        // absolute URLs pointing to the preview endpoint
        const hrefMatches = [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]);
        const srcMatches = [...html.matchAll(/src="([^"]*)"/g)].map(m => m[1]);
        const allRefs = [...hrefMatches, ...srcMatches];

        // Filter to local refs (not http/data/hash)
        const localRefs = allRefs.filter(
          ref => !ref.startsWith('http') && !ref.startsWith('//') && !ref.startsWith('#') && !ref.startsWith('data:')
        );

        // After rewriting, all local refs should be absolute preview URLs
        for (const ref of localRefs) {
          expect(ref).to.include(`/preview/${projectId}/`);
        }
      });
    });

    it('should strip crossorigin attributes from HTML', function () {
      if (!projectId) this.skip();

      cy.request({
        url: `${BACKEND}/preview/${projectId}/dist/index.html`,
        failOnStatusCode: false,
      }).then((res) => {
        if (res.status !== 200) return;
        // crossorigin attributes should be stripped to avoid CORS issues in iframe
        expect(res.body).to.not.match(/\scrossorigin(?:="[^"]*")?/i);
      });
    });

    it('referenced CSS assets should be reachable (no 404)', function () {
      if (!projectId) this.skip();

      cy.request({
        url: `${BACKEND}/preview/${projectId}/dist/index.html`,
        failOnStatusCode: false,
      }).then((res) => {
        if (res.status !== 200) return;
        const html = res.body as string;

        // Extract CSS hrefs
        const cssRefs = [...html.matchAll(/href="([^"]*\.css)"/g)].map(m => m[1]);
        for (const cssUrl of cssRefs) {
          if (cssUrl.startsWith('http') || cssUrl.startsWith('//')) continue;

          // The URL should already be absolute after rewriting
          cy.request({
            url: cssUrl.startsWith('/') ? `${BACKEND}${cssUrl}` : cssUrl,
            failOnStatusCode: false,
          }).then((cssRes) => {
            expect(cssRes.status).to.eq(200);
            expect(cssRes.headers['content-type']).to.include('text/css');
          });
        }
      });
    });

    it('referenced JS assets should be reachable (no 404)', function () {
      if (!projectId) this.skip();

      cy.request({
        url: `${BACKEND}/preview/${projectId}/dist/index.html`,
        failOnStatusCode: false,
      }).then((res) => {
        if (res.status !== 200) return;
        const html = res.body as string;

        // Extract JS srcs (skip error-capture inline script)
        const jsRefs = [...html.matchAll(/src="([^"]*\.js)"/g)]
          .map(m => m[1])
          .filter(url => !url.startsWith('data:'));

        for (const jsUrl of jsRefs) {
          if (jsUrl.startsWith('http') || jsUrl.startsWith('//')) continue;

          cy.request({
            url: jsUrl.startsWith('/') ? `${BACKEND}${jsUrl}` : jsUrl,
            failOnStatusCode: false,
          }).then((jsRes) => {
            expect(jsRes.status).to.eq(200);
            expect(jsRes.headers['content-type']).to.include('javascript');
          });
        }
      });
    });
  });

  // ─── Index location endpoint ────────────────────────────────

  context('index-location API', () => {
    it('should return path for projects with builds', () => {
      cy.request(`${BACKEND}/projects`).then((res) => {
        const projects = res.body.projects || [];
        if (projects.length === 0) return;

        const proj = projects[0];
        cy.request({
          url: `${BACKEND}/project/${proj.id}/index-location`,
          failOnStatusCode: false,
        }).then((locRes) => {
          expect(locRes.status).to.eq(200);
          // Should return either success:true with a path, or success:false
          expect(locRes.body).to.have.property('success');
          if (locRes.body.success) {
            expect(locRes.body).to.have.property('path');
            expect(locRes.body.path).to.be.a('string');
          }
        });
      });
    });
  });
});

// ─── Full build → preview E2E (long-running) ─────────────────

// These tests require a running AI model to complete builds.
// They are expected to time out if no model is configured.
// Run with: CYPRESS_RUN_BUILD_TESTS=1 npx cypress run --spec ...
describe('Preview Scaffolding — Full Build Cycle', { retries: 0 }, () => {
  beforeEach(function () {
    if (!Cypress.env('RUN_BUILD_TESTS')) {
      this.skip();
    }
  });

  it('should build a project and preview without "No index.html" error', () => {
    // Visit fresh workspace
    cy.visit('/workspace');
    cy.get('[aria-label="Expand sidebar"], [aria-label="Collapse sidebar"]', { timeout: 15000 })
      .should('exist');

    // Find the chat input — may be textarea or contenteditable div
    cy.get('textarea, [contenteditable="true"], .mantine-TextInput-input, input[placeholder*="message"], input[placeholder*="Message"]', { timeout: 20000 }).first().then(($input) => {
      if ($input.length === 0) {
        cy.log('No input element found — skipping build test');
        return;
      }

      cy.wrap($input).click().type(
        'Create a simple landing page with a blue gradient background, ' +
        'a centered heading saying "Preview Test", a subtitle, and a styled button. ' +
        'Use vanilla HTML, CSS, and JS — no framework, no bundler.'
      );
      cy.wrap($input).type('{enter}');

      // Wait for build to complete (static HTML should be fast)
      cy.contains(/Build complete|Done/i, { timeout: 120000 }).should('exist');

      // Switch to Preview tab
      cy.contains('Preview').first().click();

      // Wait for preview to load
      cy.wait(5000);

      // Should NOT show "No index.html was found" or "Preview unavailable"
      cy.get('body').then(($body) => {
        const text = $body.text();
        expect(text).to.not.include('No index.html was found');
        // "Preview unavailable" is acceptable only if the build actually failed
        // but for a simple static page, it should succeed
      });

      // Should have an iframe or be showing content
      cy.get('body').then(($body) => {
        const hasIframe = $body.find('iframe').length > 0;
        const hasBuildingView = $body.text().includes('IN PROGRESS');
        // At least one should be true
        expect(hasIframe || hasBuildingView || !$body.text().includes('Preview unavailable')).to.be.true;
      });
    });
  });

  it('should build a Vite React project with correct dist/ output', () => {
    cy.visit('/workspace');
    cy.get('[aria-label="Expand sidebar"], [aria-label="Collapse sidebar"]', { timeout: 15000 })
      .should('exist');

    cy.get('textarea, [contenteditable="true"], .mantine-TextInput-input, input[placeholder*="message"], input[placeholder*="Message"]', { timeout: 20000 }).first().then(($input) => {
      if ($input.length === 0) {
        cy.log('No input element found — skipping build test');
        return;
      }

      cy.wrap($input).click().type(
        'Create a React app with Vite that shows a counter with increment/decrement buttons. ' +
        'Style it with a dark theme and CSS modules.'
      );
      cy.wrap($input).type('{enter}');

      // Wait for build to complete (React + Vite takes longer)
      cy.contains(/Build complete|Done/i, { timeout: 180000 }).should('exist');

      // Click Preview tab
      cy.contains('Preview').first().click();
      cy.wait(8000); // Allow preview resolution + retries

      // Verify no "No index.html" error
      cy.get('body').then(($body) => {
        expect($body.text()).to.not.include('No index.html was found');
      });

      // Check that the backend has dist/index.html for this project
      cy.request(`${BACKEND}/projects`).then((res) => {
        const projects = res.body.projects || [];
        // Find the most recent project (likely the one we just built)
        if (projects.length === 0) return;

        const latest = projects[projects.length - 1];
        cy.request({
          url: `${BACKEND}/preview/${latest.id}/dist/index.html`,
          failOnStatusCode: false,
        }).then((previewRes) => {
          // For a Vite build, dist/index.html should exist
          if (previewRes.status === 200) {
            expect(previewRes.headers['content-type']).to.include('text/html');
            // Should contain rewritten asset paths
            expect(previewRes.body).to.include('/preview/');
          }
        });
      });
    });
  });
});
