/**
 * API Reference + OpenAPI Spec Route
 *
 * GET /api-docs              — interactive Scalar API Reference
 * GET /api-docs/json         — raw OpenAPI 3.1 JSON spec (Postman, code generators)
 * GET /api-docs/assets/*     — brand assets (favicon, logo) served from web/public
 *
 * Spec source of truth: ../lib/openapi.js (swagger-jsdoc → OpenAPI 3.1).
 * UI: @scalar/express-api-reference per
 * .settings/features/feature-api-scalar.md (Phase 1).
 */
import { Router, static as expressStatic } from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiReference } from '@scalar/express-api-reference';
import { getSpec } from '../lib/openapi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

const router = Router();

// Serve the raw spec JSON (code generators, Postman import, Scalar shell).
router.get('/api-docs/json', (req, res) => {
  res.json(getSpec());
});

// Brand assets — Scalar's CDN bundle fetches these client-side via the
// favicon + customCss URLs. Must be reachable from the docs origin.
router.use(
  '/api-docs/assets',
  expressStatic(PUBLIC_DIR, {
    fallthrough: false,
    immutable: true,
    maxAge: '1d',
  }),
);

// Brand overlay — read once at boot. The CSS file is small (~2 KB) and the
// route should not pay disk-read cost per request. If the file is missing
// for any reason, fall back to no overlay rather than crash.
let brandCss = '';
try {
  brandCss = readFileSync(
    path.join(__dirname, '..', 'lib', 'scalarBrand.css'),
    'utf8',
  );
} catch (err) {
  console.warn('[apiDocs] scalarBrand.css not loaded:', err.message);
}

// Scalar API Reference — fetches /api-docs/json client-side at render time
// so backend annotation changes appear without rebuilding the bundle.
router.use(
  '/api-docs',
  apiReference({
    spec: { url: '/api-docs/json' },
    theme: 'kepler',
    layout: 'modern',
    pageTitle: 'Codebase API',
    favicon: '/api-docs/assets/favicon.svg',
    metaData: {
      title: 'Codebase API',
      description:
        'Programmatic access to projects, builds, deploys, gallery, credits.',
      ogTitle: 'Codebase API Reference',
    },
    customCss: brandCss,
    defaultHttpClient: { targetKey: 'shell', clientKey: 'curl' },
    showSidebar: true,
    hideDownloadButton: false,
    searchHotKey: 'k',
    authentication: {
      preferredSecurityScheme: 'ApiKeyAuth',
    },
  }),
);

export default router;
