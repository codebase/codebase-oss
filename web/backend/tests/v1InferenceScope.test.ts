/**
 * /api/v1/inference/chat is gated by the `inference` scope: a key made for
 * inference can call it, and a build-only key cannot spend on raw inference.
 */
import { describe, expect, it, vi } from 'vitest';

const requested: string[][] = [];
vi.mock('../middleware/apiKeyAuth.js', async (importOriginal) => {
  const real: any = await importOriginal();
  return {
    ...real,
    requireApiKey: (opts: { scopes?: string[] } = {}) => {
      requested.push(opts.scopes || []);
      return (_req: any, _res: any, next: any) => next();
    },
  };
});

describe('v1 inference scope', () => {
  it('requires the inference scope, not builds:write', async () => {
    await import('../routes/v1/inference.js');
    expect(requested).toContainEqual(['inference']);
    expect(requested.flat()).not.toContain('builds:write');
  });
});
