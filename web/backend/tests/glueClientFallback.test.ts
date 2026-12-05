import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Glue provider fallback', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('uses Moonshot before unavailable legacy providers', async () => {
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-test');
    vi.stubEnv('GROQ_API_KEY', 'groq-test');
    vi.stubEnv('MOONSHOT_API_KEY', 'moonshot-test');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.cerebras.ai/v1/chat/completions');
    vi.stubEnv('GLUE_FALLBACK_URL', 'https://api.groq.com/openai/v1/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_URL', 'https://api.moonshot.ai/v1/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_MODEL', 'kimi-k2.7-code');

    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({
      choices: [{ message: { content: 'ok' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const { glueChat } = await import('../glue/glueClient.js');
    const result = await glueChat(
      [{ role: 'user', content: 'Reply ok' }],
      { model: 'gpt-oss-120b', maxTokens: 32, temperature: 0.2 },
    );

    expect(result.content).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const moonshotCall = fetchMock.mock.calls[0];
    expect(moonshotCall[0]).toBe('https://api.moonshot.ai/v1/chat/completions');
    const body = JSON.parse(String(moonshotCall[1]?.body));
    expect(body).toMatchObject({ model: 'kimi-k2.7-code', temperature: 1 });
    expect(body).not.toHaveProperty('reasoning_effort');
  });

  it('retains the configured base endpoint as a fallback', async () => {
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-test');
    vi.stubEnv('GROQ_API_KEY', 'groq-test');
    vi.stubEnv('MOONSHOT_API_KEY', 'moonshot-test');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.cerebras.ai/v1/chat/completions');
    vi.stubEnv('GLUE_FALLBACK_URL', 'https://api.groq.com/openai/v1/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_URL', 'https://api.moonshot.ai/v1/chat/completions');

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('temporarily unavailable', { status: 503 }))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: 'fallback ok' } }],
      }));
    vi.stubGlobal('fetch', fetchMock);

    const { glueChat } = await import('../glue/glueClient.js');
    const result = await glueChat(
      [{ role: 'user', content: 'Reply ok' }],
      { model: 'gpt-oss-120b', maxTokens: 32, temperature: 0.2 },
    );

    expect(result.content).toBe('fallback ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.cerebras.ai/v1/chat/completions');
    const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(body).toMatchObject({ model: 'gpt-oss-120b', temperature: 0.2 });
  });

  it('uses the supported fast model when no model override is configured', async () => {
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-test');
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('MOONSHOT_API_KEY', '');
    vi.stubEnv('GLUE_FAST_MODEL', '');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.cerebras.ai/v1/chat/completions');

    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({
      choices: [{ message: { content: 'ok' } }],
    }));
    vi.stubGlobal('fetch', fetchMock);

    const { glueChat } = await import('../glue/glueClient.js');
    await glueChat([{ role: 'user', content: 'Reply ok' }]);

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.model).toBe('gpt-oss-120b');
  });

  it('routes streaming narration through Moonshot first', async () => {
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-test');
    vi.stubEnv('GROQ_API_KEY', 'groq-test');
    vi.stubEnv('MOONSHOT_API_KEY', 'moonshot-test');
    vi.stubEnv('GLUE_SECONDARY_URL', 'https://api.moonshot.ai/v1/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_MODEL', 'kimi-k2.7-code');

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(
          'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n'
          + 'data: [DONE]\n\n',
        ));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(stream, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const onDelta = vi.fn();

    const { glueChatStream } = await import('../glue/glueClient.js');
    const result = await glueChatStream(
      [{ role: 'user', content: 'Narrate' }],
      { model: 'gpt-oss-120b', maxTokens: 32, temperature: 0.2 },
      onDelta,
    );

    expect(result).toBe('hello');
    expect(onDelta).toHaveBeenCalledWith('hello');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.moonshot.ai/v1/chat/completions');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      model: 'kimi-k2.7-code',
      temperature: 1,
      stream: true,
    });
  });

  it('uses the Z.AI key for a Z.AI glue endpoint', async () => {
    vi.stubEnv('ZHIPU_API_KEY', 'zhipu-test');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.z.ai/api/coding/paas/v4/chat/completions');
    vi.stubEnv('GLUE_FALLBACK_URL', 'https://api.z.ai/api/coding/paas/v4/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_URL', 'https://api.z.ai/api/coding/paas/v4/chat/completions');

    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      choices: [{ message: { content: 'ready' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const { glueChat } = await import('../glue/glueClient.js');
    const result = await glueChat(
      [{ role: 'user', content: 'Reply ready' }],
      { model: 'glm-5.2', maxTokens: 32, temperature: 0.2 },
    );

    expect(result.content).toBe('ready');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
      Authorization: 'Bearer zhipu-test',
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      model: 'glm-5.2',
      thinking: { type: 'disabled' },
    });
  });

  it('falls through model-not-found responses to the configured fallback model', async () => {
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-test');
    vi.stubEnv('GROQ_API_KEY', 'groq-test');
    vi.stubEnv('MOONSHOT_API_KEY', 'moonshot-test');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.cerebras.ai/v1/chat/completions');
    vi.stubEnv('GLUE_FALLBACK_URL', 'https://api.groq.com/openai/v1/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_URL', 'https://api.moonshot.ai/v1/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_MODEL', 'kimi-k2.7-code');

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('model not found', { status: 404 }))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: 'fallback-ready' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }));
    vi.stubGlobal('fetch', fetchMock);

    const { glueChat } = await import('../glue/glueClient.js');
    const result = await glueChat(
      [{ role: 'user', content: 'Reply ready' }],
      { model: 'gpt-oss-120b', maxTokens: 32, temperature: 0.2 },
    );

    expect(result.content).toBe('fallback-ready');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(body).toMatchObject({ model: 'gpt-oss-120b', temperature: 0.2 });
  });

  it('tries the next endpoint when the caller rejects a 200 reply', async () => {
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-test');
    vi.stubEnv('MOONSHOT_API_KEY', 'moonshot-test');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.cerebras.ai/v1/chat/completions');
    vi.stubEnv('GLUE_SECONDARY_URL', 'https://api.moonshot.ai/v1/chat/completions');

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '' } }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"scaffoldId":"x"}' } }] }));
    vi.stubGlobal('fetch', fetchMock);

    const { glueChat } = await import('../glue/glueClient.js');
    const result = await glueChat(
      [{ role: 'user', content: 'route' }],
      { model: 'gpt-oss-120b', accept: (content: string) => content.includes('scaffoldId') },
    );

    expect(result.content).toBe('{"scaffoldId":"x"}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails when every endpoint returns an unusable reply', async () => {
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-test');
    vi.stubEnv('MOONSHOT_API_KEY', '');
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('GLUE_BASE_URL', 'https://api.cerebras.ai/v1/chat/completions');

    const fetchMock = vi.fn(async () => Response.json({ choices: [{ message: { content: '{}' } }] }));
    vi.stubGlobal('fetch', fetchMock);

    const { glueChat } = await import('../glue/glueClient.js');
    await expect(glueChat(
      [{ role: 'user', content: 'route' }],
      { model: 'gpt-oss-120b', accept: () => false },
    )).rejects.toThrow(/unusable reply/);
  });
});
