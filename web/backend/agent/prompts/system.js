/**
 * Modular system-prompt composer (Q-59).
 *
 * This module ports the monolithic BASE_INSTRUCTIONS from
 * `web/backend/agent/systemPrompt.js` into orthogonal section modules and
 * exposes a single composer: {@link composeSystemPrompt}.
 *
 * Design contract:
 *   - Each section module exports a pure function of its options.
 *   - No per-session / per-request interpolation is allowed in the
 *     cacheable half. Anything volatile (memory, env, plan, Q&A) stays
 *     in `systemPrompt.js` and is appended by the existing builder.
 *   - The composer output with default options must be byte-for-byte
 *     equal to the legacy `BASE_INSTRUCTIONS` string, so the existing
 *     call sites keep working via a migration shim.
 *
 * Call-site integration with `conversationManager.setSystemPrompt` and
 * Anthropic `cache_control` is deferred (see priority-queue.md Q-59
 * follow-ups / feature-modular-system-prompt.md phases 3-7).
 */

import { identity } from './identity.js';
import { platform } from './platform.js';
import { tools } from './tools.js';
import { thinking } from './thinking.js';
import { howToWork } from './howToWork.js';
import { scope } from './scope.js';
import { codeQuality } from './codeQuality.js';
import { safety } from './safety.js';
import { imageGen } from './imageGen.js';
import { communication } from './communication.js';

/**
 * Sentinel that marks the boundary between the cacheable static prefix
 * (composeSystemPrompt output / BASE_INSTRUCTIONS) and the dynamic suffix
 * (scaffold facts, AGENTS.md, memory, env, plan, Q&A, follow-up, etc.)
 * appended by `buildSystemPrompt`.
 *
 * Provider adapters split the system message on this token to emit two
 * Anthropic `cache_control: ephemeral` blocks — the static prefix survives
 * volatile-section changes across builds and TTL-expired sessions. Non-
 * Anthropic providers strip the marker (along with its surrounding `---`
 * join separators) before sending.
 *
 * Chosen to be visually obvious in logs while vanishingly unlikely to
 * collide with any natural prompt content.
 */
export const SYSTEM_PROMPT_DYNAMIC_BOUNDARY = '<<<POLYVIBE_CACHE_BOUNDARY>>>';

/**
 * Second-tier sentinel marking the boundary between the per-scaffold cache
 * block (scaffold orientation + manifest summary + inlined scaffold source)
 * and the truly per-build dynamic suffix (AGENTS.md, CONTEXT.md, memory,
 * plan, Q&A, follow-up).
 *
 * Three cache blocks total when both sentinels are present:
 *   1. BASE_INSTRUCTIONS                 — shared across every build
 *   2. scaffold orientation/facts/source — shared across every build of a
 *                                          given (scaffoldId, version)
 *   3. per-build dynamic content         — no cache hit expected
 *
 * Anthropic supports up to 4 cache breakpoints; this consumes the second.
 * Non-Anthropic providers strip both sentinels.
 */
export const SYSTEM_PROMPT_SCAFFOLD_BOUNDARY = '<<<POLYVIBE_SCAFFOLD_BOUNDARY>>>';

/**
 * Regex matching the boundary marker plus the surrounding `---` separators
 * that `buildSystemPrompt`'s join introduces. Used by non-Anthropic
 * providers to strip the marker without leaving behind orphan separators.
 */
export const SYSTEM_PROMPT_DYNAMIC_BOUNDARY_RX =
  /\s*-{3,}\s*<<<POLYVIBE_CACHE_BOUNDARY>>>\s*-{3,}\s*/g;

/**
 * Symmetric regex for the scaffold-tier sentinel. Same shape as the dynamic
 * boundary regex; both are stripped in the same pass by non-Anthropic
 * providers via SYSTEM_PROMPT_ALL_BOUNDARIES_RX.
 */
export const SYSTEM_PROMPT_SCAFFOLD_BOUNDARY_RX =
  /\s*-{3,}\s*<<<POLYVIBE_SCAFFOLD_BOUNDARY>>>\s*-{3,}\s*/g;

/**
 * Combined regex that matches either sentinel — convenience for callers
 * that just want all our cache markers gone (e.g. OpenAI-compatible
 * providers that ignore cache_control entirely).
 */
export const SYSTEM_PROMPT_ALL_BOUNDARIES_RX =
  /\s*-{3,}\s*<<<POLYVIBE_(?:CACHE|SCAFFOLD)_BOUNDARY>>>\s*-{3,}\s*/g;

/**
 * @typedef {object} SystemPromptOptions
 * @property {'agent'|'chat'} [mode='agent']  - Chat mode emits a trimmed prompt (no build-output / image-gen).
 * @property {boolean} [enableBulkEdits=true] - Toggles the multi_edit tool paragraph.
 * @property {boolean} [enableImageGen=true]  - Toggles the generate_image tool line AND the Image Generation section.
 * @property {boolean} [includeThinking=true]  - Toggles the Thinking section.
 * @property {'next'|'react'|'vanilla'|'convex'|null} [scaffoldKind=null]
 *           - Reserved for future scaffold-specific blocks (convexGuidelines). Currently unused
 *             in the cacheable output to preserve byte-parity with the legacy prompt.
 */

/**
 * Resolve a partial options object into a fully-defaulted one.
 * @param {Partial<SystemPromptOptions>} [options]
 * @returns {Required<Omit<SystemPromptOptions, 'scaffoldKind'>> & { scaffoldKind: SystemPromptOptions['scaffoldKind'] }}
 */
export function resolveOptions(options = {}) {
  const mode = options.mode === 'chat' ? 'chat' : 'agent';
  return {
    mode,
    enableBulkEdits: options.enableBulkEdits !== false,
    enableImageGen: options.enableImageGen !== false,
    includeThinking:
      options.includeThinking !== undefined ? options.includeThinking : true,
    scaffoldKind: options.scaffoldKind ?? null,
  };
}

/**
 * Compose the cacheable base system prompt from modular sections.
 *
 * With default options this returns the same string as the legacy
 * `BASE_INSTRUCTIONS` constant in `systemPrompt.js` (byte-for-byte).
 *
 * @param {Partial<SystemPromptOptions>} [options]
 * @returns {string}
 */
export function composeSystemPrompt(options) {
  const opts = resolveOptions(options);
  const sections = [identity()];

  sections.push(platform());

  sections.push(tools({
    enableBulkEdits: opts.enableBulkEdits,
    enableImageGen: opts.enableImageGen,
  }));

  if (opts.includeThinking) {
    sections.push(thinking());
  }

  sections.push(howToWork());
  sections.push(scope());
  sections.push(codeQuality());

  sections.push(safety());

  if (opts.enableImageGen) {
    sections.push(imageGen());
  }

  sections.push(communication());

  return sections.join('\n\n');
}

/**
 * List the section names the composer produced, in order, given options.
 * Useful for tests / debug dumps.
 * @param {Partial<SystemPromptOptions>} [options]
 * @returns {string[]}
 */
export function describeSections(options) {
  const opts = resolveOptions(options);
  const names = ['identity', 'platform', 'tools'];
  if (opts.includeThinking) names.push('thinking');
  names.push('howToWork', 'scope', 'codeQuality');
  names.push('safety');
  if (opts.enableImageGen) names.push('imageGen');
  names.push('communication');
  return names;
}
