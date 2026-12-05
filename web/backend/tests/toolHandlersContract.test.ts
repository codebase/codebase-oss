/**
 * Tool Handlers — contract test
 *
 * Pins the exact set AND order of handler names createToolHandlers returns.
 * The order is model-visible: agentLoop lists Object.keys(toolHandlers) in
 * its "Unknown tool" error, so splitting the handlers across modules must
 * not reorder or drop any of them.
 */
import { describe, it, expect } from 'vitest';
import os from 'os';
import { createToolHandlers, backendUnavailableDirective } from '../agent/toolHandlers.js';
import * as toolHandlersModule from '../agent/toolHandlers.js';

const EXPECTED_TOOL_NAMES = [
  'shell',
  'read_file',
  'write_file',
  'edit_file',
  'multi_edit',
  'list_files',
  'task_create',
  'task_update',
  'task_list',
  'propose_plan',
  'ask_user',
  'save_memory',
  'backend_provision',
  'backend_create_table',
  'backend_seed',
  'backend_query',
  'web_search',
  'web_read',
  'search_files',
  'generate_image',
  'execute',
];

describe('createToolHandlers contract', () => {
  it('returns exactly the known tool names in their historical order', () => {
    const handlers = createToolHandlers(os.tmpdir());
    expect(Object.keys(handlers)).toEqual(EXPECTED_TOOL_NAMES);
  });

  it('returns an async function for every tool', () => {
    const handlers = createToolHandlers(os.tmpdir(), { projectId: 'p1', session: {} });
    for (const name of EXPECTED_TOOL_NAMES) {
      expect(typeof handlers[name]).toBe('function');
      expect(handlers[name].constructor.name).toBe('AsyncFunction');
    }
  });

  it('keeps the module export surface unchanged', () => {
    expect(Object.keys(toolHandlersModule).sort()).toEqual(
      ['backendUnavailableDirective', 'createToolHandlers'],
    );
    expect(backendUnavailableDirective()).toMatch(/^BACKEND UNAVAILABLE: /);
  });

  it('shares one fileStateCache with the session across handler sets', () => {
    const session: any = {};
    createToolHandlers(os.tmpdir(), { session });
    const first = session.fileStateCache;
    expect(first).toBeTruthy();
    createToolHandlers(os.tmpdir(), { session });
    expect(session.fileStateCache).toBe(first);
  });
});
