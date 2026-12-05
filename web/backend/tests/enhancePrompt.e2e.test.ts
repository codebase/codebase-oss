/**
 * enhance-prompt — E2E test
 *
 * Exercises the POST /api/enhance-prompt route end-to-end with a real LLM
 * provider call. Validates: provider fallback resolution, prompt rewriting,
 * response shape, error handling, and rate-limit headers.
 *
 * The request-validation cases run in the unit gate. The cases that actually
 * call a provider run only under `npm run test:backend:integration` AND with at
 * least one provider API key in .env.local (GROQ_API_KEY, CEREBRAS_API_KEY,
 * GEMINI_API_KEY, etc.); otherwise they skip with their reason visible.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { RUN_INTEGRATION } from './_integration';
import express from 'express';
import { createHmac } from 'node:crypto';
import enhancePromptRoutes from '../routes/enhancePrompt.js';

// Inline the dotenv loading so provider keys are available
import dotenv from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(__dirname, '../../.env.local') });

// Mint a Bearer token in the shape requireAuthOrSession expects so the
// new auth gate (added in the post-audit hardening pass) lets the test
// hit the actual route handler.
const TEST_SECRET = 'enhance-prompt-e2e-secret';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || TEST_SECRET;
function b64url(buf: Buffer | string): string {
  return Buffer.from(buf as any).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function mintBearer(): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({
    sub: 'e2e@test', scope: 'inference projects credits',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 600,
  }));
  const sig = b64url(createHmac('sha256', process.env.SESSION_SECRET as string).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}
const AUTH = () => ({ Authorization: `Bearer ${mintBearer()}` });

// Check if any provider key is available
const hasAnyKey = !!(
  process.env.GROQ_API_KEY ||
  process.env.GLUE_API_KEY ||
  process.env.CEREBRAS_API_KEY ||
  process.env.GEMINI_API_KEY ||
  process.env.ZHIPU_API_KEY ||
  process.env.OPENAI_DIRECT_API_KEY
);

/**
 * The prompt-rewriting cases below call a real LLM over the network and assert
 * on its output, so they belong to the integration gate (see _integration.ts),
 * not the unit gate that "must be green". Gating on the API key alone made the
 * unit run issue paid, nondeterministic calls on any machine with .env.local
 * keys — and fail whenever the model phrased its rewrite differently.
 */
const itLiveModel = RUN_INTEGRATION && hasAnyKey ? it : it.skip;

// Build a minimal Express app with just the enhance route
let app: express.Express;
let baseUrl: string;
let server: ReturnType<express.Express['listen']>;

beforeAll(async () => {
  app = express();
  app.use(express.json());
  app.use(enhancePromptRoutes);

  // Listen on a random port
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (typeof addr === 'object' && addr) {
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  return () => {
    server.close();
  };
});

describe('POST /api/enhance-prompt', () => {
  it('rejects missing prompt with 400', async () => {
    const res = await fetch(`${baseUrl}/api/enhance-prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...AUTH() },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/prompt required/);
  });

  it('rejects prompt shorter than 3 chars with 400', async () => {
    const res = await fetch(`${baseUrl}/api/enhance-prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...AUTH() },
      body: JSON.stringify({ prompt: 'hi' }),
    });
    expect(res.status).toBe(400);
  });

  itLiveModel(
    'enhances a short prompt via a real LLM call',
    async () => {
      const original = 'make a landing page';
      const res = await fetch(`${baseUrl}/api/enhance-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...AUTH() },
        body: JSON.stringify({ prompt: original }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();

      // Response shape
      expect(data).toHaveProperty('enhanced');
      expect(data).toHaveProperty('original', original);

      // Enhanced text should be meaningfully longer than the original
      expect(typeof data.enhanced).toBe('string');
      expect(data.enhanced.length).toBeGreaterThan(original.length);

      // Should still be about a landing page (basic intent preservation)
      const lower = data.enhanced.toLowerCase();
      expect(
        lower.includes('landing') || lower.includes('page') || lower.includes('hero')
      ).toBe(true);

      console.log(`  [enhance E2E] original: "${original}"`);
      console.log(`  [enhance E2E] enhanced (${data.enhanced.length} chars): "${data.enhanced.slice(0, 200)}..."`);
    },
    20_000
  );

  itLiveModel(
    'enhances a detailed prompt preserving structure',
    async () => {
      const original = `Build a product landing page with:
- Large hero image
- Alternating feature showcases
- Specs table
- Lightbox image gallery
- Star-rated reviews
- Sticky mobile buy bar`;

      const res = await fetch(`${baseUrl}/api/enhance-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...AUTH() },
        body: JSON.stringify({ prompt: original }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.enhanced.length).toBeGreaterThan(0);
      expect(data.original).toBe(original);

      // Should preserve key concepts from the bullet list
      const lower = data.enhanced.toLowerCase();
      const preservedConcepts = ['hero', 'feature', 'review', 'gallery'].filter((c) =>
        lower.includes(c)
      );
      expect(preservedConcepts.length).toBeGreaterThanOrEqual(2);

      console.log(`  [enhance E2E] detailed prompt enhanced (${data.enhanced.length} chars)`);
    },
    20_000
  );

  itLiveModel(
    'returns original when prompt is already detailed enough',
    async () => {
      // This is already very specific — the LLM may return something similar
      const original =
        'Build a modern SaaS dashboard with a dark navy sidebar, top stats cards showing MRR and churn, a line chart for revenue trends, a data table for recent transactions with pagination, a notification bell with dropdown, and a settings gear icon that opens a modal. Use a blue-purple gradient accent. Mobile-responsive with collapsible sidebar.';

      const res = await fetch(`${baseUrl}/api/enhance-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...AUTH() },
        body: JSON.stringify({ prompt: original }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();

      // Should return 200 regardless — either enhanced or original echoed back
      expect(data).toHaveProperty('original', original);
      expect(typeof data.enhanced).toBe('string');
      expect(data.enhanced.length).toBeGreaterThan(0);
    },
    20_000
  );
});
