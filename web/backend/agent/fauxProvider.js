/**
 * Deterministic provider for agent-loop and preview-convergence tests.
 *
 * Inspired by pi-mono's faux model harness: tests script responses as plain
 * text, tool calls, delays, or failures and receive OpenAI-compatible stream
 * chunks without hitting a real model provider.
 */

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeToolCall(toolCall, index) {
  const name = toolCall.name || toolCall.function?.name;
  const args = toolCall.args ?? toolCall.arguments ?? toolCall.function?.arguments ?? {};
  const id = toolCall.id || `faux_call_${index + 1}`;
  return {
    index,
    id,
    function: {
      name,
      arguments: typeof args === 'string' ? args : JSON.stringify(args),
    },
  };
}

function textChunk(text, finishReason = null, usage = undefined) {
  return {
    choices: [{
      delta: text ? { content: text } : {},
      finish_reason: finishReason,
    }],
    ...(usage ? { usage } : {}),
  };
}

function toolCallChunk(toolCall, finishReason = null, usage = undefined) {
  return {
    choices: [{
      delta: { tool_calls: [toolCall] },
      finish_reason: finishReason,
    }],
    ...(usage ? { usage } : {}),
  };
}

export async function* streamFauxResponse(response = {}) {
  if (response.delayMs) await sleep(response.delayMs);
  if (response.error) {
    throw response.error instanceof Error ? response.error : new Error(String(response.error));
  }

  const usage = response.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  const finishReason = response.finishReason || (response.toolCalls?.length ? 'tool_calls' : 'stop');

  if (Array.isArray(response.chunks)) {
    for (const chunk of response.chunks) {
      yield chunk;
    }
    return;
  }

  if (response.text) {
    const deltas = Array.isArray(response.text) ? response.text : [response.text];
    for (let i = 0; i < deltas.length; i++) {
      yield textChunk(deltas[i], i === deltas.length - 1 && !response.toolCalls?.length ? finishReason : null, usage);
    }
  }

  if (Array.isArray(response.toolCalls) && response.toolCalls.length > 0) {
    const normalized = response.toolCalls.map(normalizeToolCall);
    for (let i = 0; i < normalized.length; i++) {
      yield toolCallChunk(normalized[i], i === normalized.length - 1 ? finishReason : null, usage);
    }
  }

  if (!response.text && !response.toolCalls?.length) {
    yield textChunk('', finishReason, usage);
  }
}

export function createFauxProvider(responses = []) {
  let callIndex = 0;
  const calls = [];

  return {
    calls,
    streamChat(request) {
      calls.push(request);
      const response = responses[callIndex] ?? responses[responses.length - 1] ?? {};
      callIndex++;
      return streamFauxResponse(response);
    },
  };
}
