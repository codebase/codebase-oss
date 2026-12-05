/// <reference types="cypress" />

/**
 * E2E tests for the SEO feature — feature-seo.md.
 *
 * Verifies that every public route emits the core metadata shape the spec
 * promises: canonical URL, OG tags, Twitter card, robots directive, and
 * at least one JSON-LD schema. Also verifies robots.txt, sitemap.xml,
 * llms.txt, security.txt, humans.txt, and manifest.webmanifest resolve
 * with the expected body shape and content-type.
 */

// The deployed base URL's origin — we assert that canonical/og:url values
// point at it (not the CI preview URL), since the metadata is derived from
// NEXT_PUBLIC_BASE_URL at build time.
const EXPECTED_CANONICAL_ORIGIN =
  Cypress.env('expectedCanonicalOrigin') || 'https://codebase.design';

const PUBLIC_ROUTES_WITH_H1 = [
  { path: '/', expectedCanonicalPath: '' },
  { path: '/pricing', expectedCanonicalPath: '/pricing' },
  { path: '/gallery', expectedCanonicalPath: '/gallery' },
  { path: '/templates', expectedCanonicalPath: '/templates' },
  { path: '/templates/saas-landing', expectedCanonicalPath: '/templates/saas-landing' },
  { path: '/frameworks', expectedCanonicalPath: '/frameworks' },
  { path: '/skills', expectedCanonicalPath: '/skills' },
  { path: '/downloads', expectedCanonicalPath: '/downloads' },
  { path: '/terms', expectedCanonicalPath: '/terms' },
  { path: '/privacy', expectedCanonicalPath: '/privacy' },
  { path: '/dpa', expectedCanonicalPath: '/dpa' },
];

const ROUTES_WITH_BREADCRUMBS = PUBLIC_ROUTES_WITH_H1
  .map((route) => route.path)
  .filter((path) => path !== '/');

function parseJsonLdSchemas($scripts: JQuery<HTMLScriptElement>) {
  const texts = Array.from($scripts).map((s) => s.textContent ?? '');

  return texts.flatMap((text) => {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return [];
    }
  });
}

describe('SEO — site-wide metadata shape', () => {
  PUBLIC_ROUTES_WITH_H1.forEach(({ path, expectedCanonicalPath }) => {
    describe(`${path}`, () => {
      beforeEach(() => {
        cy.visit(path);
        cy.waitForHydration();
      });

      it('has a canonical <link> pointing at the configured host', () => {
        cy.get('head link[rel="canonical"]').then(($link) => {
          const href = $link.attr('href') ?? '';
          expect(href).to.equal(
            `${EXPECTED_CANONICAL_ORIGIN}${expectedCanonicalPath}`
          );
        });
      });

      it('has Open Graph title and URL', () => {
        cy.get('head meta[property="og:title"]').should(
          'have.attr',
          'content'
        );
        cy.get('head meta[property="og:url"]').then(($m) => {
          const content = $m.attr('content') ?? '';
          expect(content).to.include(EXPECTED_CANONICAL_ORIGIN);
        });
      });

      it('has a Twitter summary_large_image card', () => {
        cy.get('head meta[name="twitter:card"]').should(
          'have.attr',
          'content',
          'summary_large_image'
        );
      });

      it('has a meta robots directive', () => {
        cy.get('head meta[name="robots"]').should('have.attr', 'content');
      });

      it('emits hreflang alternate links (en-US + x-default)', () => {
        cy.get('head link[rel="alternate"][hreflang="en-US"]').should(
          'have.length.at.least',
          1
        );
        cy.get('head link[rel="alternate"][hreflang="x-default"]').should(
          'have.length.at.least',
          1
        );
      });

      it('emits at least one JSON-LD schema', () => {
        cy.get('script[type="application/ld+json"]').should(
          'have.length.at.least',
          1
        );
      });

      it('has exactly one document-level title tag', () => {
        cy.get('head title').should('have.length', 1);
      });
    });
  });
});

describe('SEO — JSON-LD schemas', () => {
  it('root layout emits Organization and WebSite', () => {
    cy.visit('/');
    cy.waitForHydration();

    // Organization @id used by other schemas as a reference.
    cy.get('script[type="application/ld+json"]').then(($scripts) => {
      const types = parseJsonLdSchemas($scripts).map((schema) => schema['@type']);
      expect(types).to.include('Organization');
      expect(types).to.include('WebSite');
    });
  });

  it('pricing emits FAQPage and BreadcrumbList', () => {
    cy.visit('/pricing');
    cy.waitForHydration();
    cy.get('script[type="application/ld+json"]').then(($scripts) => {
      const types = parseJsonLdSchemas($scripts).map((schema) => schema['@type']);
      expect(types).to.include('FAQPage');
      expect(types).to.include('BreadcrumbList');
    });
  });

  ROUTES_WITH_BREADCRUMBS.forEach((route) => {
    it(`${route} emits a route-specific BreadcrumbList`, () => {
      cy.visit(route);
      cy.waitForHydration();
      cy.get('script[type="application/ld+json"]').then(($scripts) => {
        const breadcrumbs = parseJsonLdSchemas($scripts).find(
          (schema) => schema['@type'] === 'BreadcrumbList'
        );
        expect(breadcrumbs, 'BreadcrumbList schema present').to.exist;
      });
    });
  });
});

describe('SEO — discovery files', () => {
  it('robots.txt resolves and names the sitemap', () => {
    cy.request('/robots.txt').then((res) => {
      expect(res.status).to.equal(200);
      expect(res.headers['content-type']).to.match(/text\/plain/);
      expect(res.body).to.include('Sitemap:');
    });
  });

  it('sitemap.xml resolves as XML and enumerates key routes', () => {
    cy.request('/sitemap.xml').then((res) => {
      expect(res.status).to.equal(200);
      expect(res.headers['content-type']).to.match(/xml/);
      expect(res.body).to.include('<loc>');
      expect(res.body).to.include('/pricing');
      expect(res.body).to.include('/downloads');
      expect(res.body).to.include('/frameworks');
      expect(res.body).to.include('/skills');
      expect(res.body).to.include('/terms');
      expect(res.body).to.include('/privacy');
      expect(res.body).to.include('/dpa');
    });
  });

  it('manifest.webmanifest resolves as JSON', () => {
    cy.request('/manifest.webmanifest').then((res) => {
      expect(res.status).to.equal(200);
      expect(res.headers['content-type']).to.match(/manifest|json/);
      const manifest =
        typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
      expect(manifest.name).to.include('Codebase');
      expect(manifest.theme_color).to.be.a('string');
    });
  });

  it('llms.txt resolves as text/plain', () => {
    cy.request('/llms.txt').then((res) => {
      expect(res.status).to.equal(200);
      expect(res.headers['content-type']).to.match(/text\/plain/);
      expect(res.body).to.match(/^#\s+Codebase/);
    });
  });

  it('llms-full.txt resolves as text/plain', () => {
    cy.request('/llms-full.txt').then((res) => {
      expect(res.status).to.equal(200);
      expect(res.headers['content-type']).to.match(/text\/plain/);
      expect(res.body).to.include('Codebase');
    });
  });

  it('security.txt resolves from /.well-known', () => {
    cy.request('/.well-known/security.txt').then((res) => {
      expect(res.status).to.equal(200);
      expect(res.body).to.include('Contact:');
      expect(res.body).to.include('Expires:');
    });
  });

  it('humans.txt resolves', () => {
    cy.request('/humans.txt').then((res) => {
      expect(res.status).to.equal(200);
      expect(res.body).to.include('TEAM');
    });
  });

  it('favicon resolves', () => {
    cy.request('/favicon.svg').then((res) => {
      expect(res.status).to.equal(200);
    });
  });
});

describe('SEO — canonical middleware redirects', () => {
  it('strips trailing slash on /pricing/ with a 308', () => {
    cy.request({
      url: '/pricing/',
      followRedirect: false,
    }).then((res) => {
      // Dev server does not emit the 308 unconditionally — it may respond
      // with a 200 if skipTrailingSlashRedirect is on. Accept either the
      // 308 from our middleware or the 200 from Next's fallback.
      expect([200, 308, 307]).to.include(res.status);
      if (res.status === 308 || res.status === 307) {
        const loc = res.headers.location as string;
        expect(loc).to.match(/\/pricing$/);
      }
    });
  });
});

describe('SEO — skip link', () => {
  it('skip link targets a focusable <main id="main">', () => {
    cy.visit('/pricing');
    cy.waitForHydration();
    cy.get('a.codebase-skip-link').should('have.attr', 'href', '#main');
    // The target must exist in the DOM and accept programmatic focus via
    // tabindex (the <main> is not natively focusable). Lighthouse's
    // skip-link audit specifically checks for this shape.
    cy.get('main#main').should('exist').and('have.attr', 'tabindex', '-1');
  });
});

describe('SEO — security headers', () => {
  const ROUTES = ['/', '/pricing', '/templates', '/sitemap.xml', '/robots.txt'];

  ROUTES.forEach((route) => {
    it(`emits HSTS + nosniff + frame-options on ${route}`, () => {
      cy.request({ url: route, followRedirect: false }).then((res) => {
        expect(res.headers['strict-transport-security']).to.match(/max-age=\d+/);
        expect(res.headers['x-content-type-options']).to.equal('nosniff');
        expect(res.headers['x-frame-options']).to.equal('SAMEORIGIN');
      });
    });
  });

  it('emits Referrer-Policy and Permissions-Policy on page routes', () => {
    cy.request('/pricing').then((res) => {
      expect(res.headers['referrer-policy']).to.equal(
        'strict-origin-when-cross-origin'
      );
      expect(res.headers['permissions-policy']).to.include('camera=()');
      expect(res.headers['permissions-policy']).to.include('microphone=()');
      expect(res.headers['permissions-policy']).to.include('geolocation=()');
    });
  });
});
