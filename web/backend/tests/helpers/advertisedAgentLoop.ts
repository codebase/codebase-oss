/**
 * Control-flow tests drive agentLoop with bare handler maps and no tool
 * definitions. The loop only executes advertised tools, so this shim
 * advertises every handler the test supplied when it passed no tools.
 */
// @ts-ignore - JS module without type declarations
import { agentLoop as realAgentLoop } from '../../agent/agentLoop.js';

export function advertiseHandlers(toolHandlers: Record<string, unknown> = {}) {
  return Object.keys(toolHandlers).map((name) => ({
    type: 'function',
    function: { name, parameters: {} },
  }));
}

export function agentLoop(options: any) {
  const tools = Array.isArray(options?.tools) && options.tools.length > 0
    ? options.tools
    : advertiseHandlers(options?.toolHandlers);
  return realAgentLoop({ ...options, tools });
}
