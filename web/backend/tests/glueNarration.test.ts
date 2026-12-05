import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function stream(chunks: Record<string, unknown>[]) {
  return new Response(chunks.map(delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join('') + 'data: [DONE]\n\n');
}

describe('LLM build narration', () => {
  it('never streams split tool markup or its arguments into a status update', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream([
      { content: 'Adding named lists. <fun' },
      { content: 'ction_calls><invoke name="read_file">' },
      { content: '<parameter name="path">private.txt</parameter></invoke></function_calls>' },
    ])));
    const { glueNarrate } = await import('../glue/glueClient.js');
    const onDelta = vi.fn();
    expect(await glueNarrate(['Added named lists'], { onDelta })).toBe('Adding named lists.');
    expect(onDelta.mock.calls.map(([text]) => text).join('')).toBe('Adding named lists. ');
  });

  beforeEach(() => {
    vi.stubEnv('MOONSHOT_API_KEY', 'moonshot-test');
    vi.stubEnv('FIREWORKS_API_KEY', 'fireworks-test');
    vi.stubEnv('GLUE_SECONDARY_URL', 'https://api.moonshot.ai/v1/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_MODEL', 'kimi-k2.7-code');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.fireworks.ai/inference/v1/chat/completions');
    vi.stubEnv('GLUE_FALLBACK_URL', 'https://api.fireworks.ai/inference/v1/chat/completions');
    vi.stubEnv('GLUE_FAST_MODEL', 'accounts/fireworks/models/gpt-oss-120b');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('leaves reasoning headroom for periodic narration while bounding project context', async () => {
    const fetchMock = vi.fn().mockResolvedValue(stream([{ content: 'Adding habit streaks and saving your daily progress.' }]));
    vi.stubGlobal('fetch', fetchMock);
    const { glueNarrate } = await import('../glue/glueClient.js');

    const result = await glueNarrate(['Added streak counts and local persistence'], {
      originalPrompt: 'x'.repeat(20_000),
      isFollowUp: true,
      followUpPrompt: 'y'.repeat(20_000),
    });

    expect(result).toContain('habit streaks');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.max_tokens).toBe(512);
    expect(body.messages.at(-1).content.length).toBeLessThan(2000);
    expect(body).not.toHaveProperty('reasoning_effort');
  });

  it('leaves the same headroom for the opening sentence', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: 'Building a habit tracker with daily streaks.' } }] }));
    vi.stubGlobal('fetch', fetchMock);
    const { glueOpeningNarration } = await import('../glue/glueClient.js');

    await expect(glueOpeningNarration({ originalPrompt: 'x'.repeat(20_000) })).resolves.toContain('habit tracker');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.max_tokens).toBe(512);
    expect(body.messages.at(-1).content.length).toBeLessThan(700);
  });

  it('falls through a reasoning-only 200 stream without exposing hidden reasoning', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(stream([{ reasoning_content: 'private model reasoning' }]))
      .mockResolvedValueOnce(stream([{ content: 'Saving your habits ' }, { content: 'between visits.' }]));
    vi.stubGlobal('fetch', fetchMock);
    const onDelta = vi.fn();
    const { glueNarrate } = await import('../glue/glueClient.js');

    await expect(glueNarrate(['Added local persistence'], { onDelta })).resolves.toBe('Saving your habits between visits.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onDelta.mock.calls.map(([text]) => text).join('')).toBe('Saving your habits between visits.');
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body).toMatchObject({ model: 'accounts/fireworks/models/gpt-oss-120b', reasoning_effort: 'low', max_tokens: 512 });
  });

  it('falls through tool-only narration without streaming its arguments', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(stream([{ content: '&l' }, { content: 't;function_calls>private.txt' }]))
      .mockResolvedValueOnce(stream([{ content: 'Saving your changes.' }]));
    vi.stubGlobal('fetch', fetchMock);
    const { glueNarrate } = await import('../glue/glueClient.js');
    const onDelta = vi.fn();
    await expect(glueNarrate(['Saved files'], { onDelta })).resolves.toBe('Saving your changes.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onDelta.mock.calls.map(([text]) => text).join('')).toBe('Saving your changes.');
  });

  it('filters tool markup from the opening update too', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      choices: [{ message: { content: 'Building your tracker. <invoke name="read_file">private.txt</invoke>' } }],
    })));
    const { glueOpeningNarration } = await import('../glue/glueClient.js');
    await expect(glueOpeningNarration({ originalPrompt: 'A habit tracker' })).resolves.toBe('Building your tracker.');
  });

  it('rejects an all-empty stream rather than reporting silent success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(stream([{ content: '   ' }]))));
    const { glueNarrate } = await import('../glue/glueClient.js');
    await expect(glueNarrate(['Added a habit form'])).rejects.toThrow('no visible text');
  });

  it('falls through an empty opening response to a usable provider reply', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '', reasoning_content: 'hidden' }, finish_reason: 'length' }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'Adding streaks to your habit tracker.' } }] }));
    vi.stubGlobal('fetch', fetchMock);
    const { glueOpeningNarration } = await import('../glue/glueClient.js');

    await expect(glueOpeningNarration({ originalPrompt: 'A habit tracker' })).resolves.toBe('Adding streaks to your habit tracker.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps opening narration failure nonblocking when every provider is empty', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(Response.json({ choices: [{ message: { content: '' } }] }))));
    const { glueOpeningNarration } = await import('../glue/glueClient.js');
    await expect(glueOpeningNarration({ originalPrompt: 'A habit tracker' })).resolves.toBeNull();
  });
});
