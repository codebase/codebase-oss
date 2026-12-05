import { afterEach, describe, expect, it, vi } from 'vitest';

describe('glueBuildComplete', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function callWith(request: string) {
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-test');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.cerebras.ai/v1/chat/completions');
    vi.stubEnv('GLUE_FALLBACK_URL', '');
    vi.stubEnv('GLUE_SECONDARY_URL', '');
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      choices: [{ message: { content: '"Made the header sticky."' } }],
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { glueBuildComplete } = await import('../glue/glueClient.js');
    const result = await glueBuildComplete('Build a landing page', 'src/Header.tsx', true, request, '');
    return { result, body: JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) };
  }

  it('describes a follow-up from the change requested and the files it changed', async () => {
    const { result, body } = await callWith('Make the header sticky');
    expect(result).toBe('Made the header sticky.');
    const user = body.messages.find((m: { role: string }) => m.role === 'user').content;
    expect(user).toContain('Change requested: "Make the header sticky"');
    expect(user).toContain('Files changed: src/Header.tsx');
  });

  it('leaves room for a reasoning model to think before it answers', async () => {
    const { body } = await callWith('Make the header sticky');
    expect(body.max_tokens).toBeGreaterThanOrEqual(300);
  });

  it('caps a long API request so the summary prompt stays small', async () => {
    const { body } = await callWith(`Spec:\n${'x'.repeat(20_000)}`);
    const user = body.messages.find((m: { role: string }) => m.role === 'user').content;
    expect(user.length).toBeLessThan(2_500);
  });
});
