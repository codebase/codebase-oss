/**
 * Tool Definitions — Unit Tests
 *
 * Tests that all tool definitions have valid JSON Schema structure,
 * required fields, sensible descriptions, and correct parameter constraints.
 */
import { afterEach, describe, it, expect } from 'vitest';
import {
  BACKEND_TOOL_DEFINITIONS,
  TOOL_DEFINITIONS,
  PARALLEL_SAFE_TOOLS,
  getBackendToolDefinitions,
} from '../agent/toolDefinitions.js';

const originalBackendFlag = process.env.FEATURE_AI_BACKEND_TOOLS;
const originalControlSecret = process.env.CONTROL_PLANE_SECRET;

afterEach(() => {
  if (originalBackendFlag === undefined) delete process.env.FEATURE_AI_BACKEND_TOOLS;
  else process.env.FEATURE_AI_BACKEND_TOOLS = originalBackendFlag;

  if (originalControlSecret === undefined) delete process.env.CONTROL_PLANE_SECRET;
  else process.env.CONTROL_PLANE_SECRET = originalControlSecret;
});

describe('TOOL_DEFINITIONS', () => {
  it('should export a non-empty array', () => {
    expect(Array.isArray(TOOL_DEFINITIONS)).toBe(true);
    expect(TOOL_DEFINITIONS.length).toBeGreaterThan(0);
  });

  it.each(TOOL_DEFINITIONS.map((t: any) => [t.function.name, t]))(
    'tool "%s" should have valid structure',
    (_name: string, tool: any) => {
      // Top-level shape
      expect(tool.type).toBe('function');
      expect(tool.function).toBeDefined();
      expect(typeof tool.function.name).toBe('string');
      expect(tool.function.name.length).toBeGreaterThan(0);

      // Description
      expect(typeof tool.function.description).toBe('string');
      expect(tool.function.description.length).toBeGreaterThan(10);

      // Parameters
      expect(tool.function.parameters).toBeDefined();
      expect(tool.function.parameters.type).toBe('object');
      expect(tool.function.parameters.properties).toBeDefined();
    },
  );

  it('should have unique tool names', () => {
    const names = TOOL_DEFINITIONS.map((t: any) => t.function.name);
    const unique = new Set(names);
    expect(unique.size).toBe(names.length);
  });

  it('should have required fields listed only from known properties', () => {
    for (const tool of TOOL_DEFINITIONS as any[]) {
      const fn = tool.function;
      if (fn.parameters.required) {
        const props = Object.keys(fn.parameters.properties);
        for (const req of fn.parameters.required) {
          expect(props).toContain(req);
        }
      }
    }
  });

  it('should have all string properties with type "string"', () => {
    for (const tool of TOOL_DEFINITIONS as any[]) {
      const props = tool.function.parameters.properties;
      for (const [key, value] of Object.entries(props) as any) {
        if (value.type) {
          expect(['string', 'number', 'boolean', 'array', 'object']).toContain(value.type);
        }
      }
    }
  });
});

describe('specific tool schemas', () => {
  it('shell tool requires "command"', () => {
    const shell = TOOL_DEFINITIONS.find((t: any) => t.function.name === 'shell') as any;
    expect(shell).toBeDefined();
    expect(shell!.function.parameters.required).toContain('command');
  });

  it('read_file tool requires "path"', () => {
    const readFile = TOOL_DEFINITIONS.find((t: any) => t.function.name === 'read_file') as any;
    expect(readFile).toBeDefined();
    expect(readFile!.function.parameters.required).toContain('path');
  });

  it('write_file tool requires "path" and "content"', () => {
    const writeFile = TOOL_DEFINITIONS.find((t: any) => t.function.name === 'write_file') as any;
    expect(writeFile).toBeDefined();
    expect(writeFile!.function.parameters.required).toContain('path');
    expect(writeFile!.function.parameters.required).toContain('content');
  });

  it('edit_file tool requires "path", "old_text", and "new_text"', () => {
    const editFile = TOOL_DEFINITIONS.find((t: any) => t.function.name === 'edit_file') as any;
    expect(editFile).toBeDefined();
    expect(editFile!.function.parameters.required).toEqual(
      expect.arrayContaining(['path', 'old_text', 'new_text']),
    );
  });

  it('search_files tool requires "pattern"', () => {
    const searchFiles = TOOL_DEFINITIONS.find((t: any) => t.function.name === 'search_files') as any;
    expect(searchFiles).toBeDefined();
    expect(searchFiles!.function.parameters.required).toContain('pattern');
  });

  it('web_search tool requires "query"', () => {
    const webSearch = TOOL_DEFINITIONS.find((t: any) => t.function.name === 'web_search') as any;
    expect(webSearch).toBeDefined();
    expect(webSearch!.function.parameters.required).toContain('query');
  });

  it('generate_image tool requires "prompt" and "path"', () => {
    const genImage = TOOL_DEFINITIONS.find((t: any) => t.function.name === 'generate_image') as any;
    expect(genImage).toBeDefined();
    expect(genImage!.function.parameters.required).toContain('prompt');
    expect(genImage!.function.parameters.required).toContain('path');
  });

  it('multi_edit tool requires "edits" with array items', () => {
    const multiEdit = TOOL_DEFINITIONS.find((t: any) => t.function.name === 'multi_edit') as any;
    expect(multiEdit).toBeDefined();
    expect(multiEdit!.function.parameters.required).toContain('edits');
    const editsSchema = multiEdit!.function.parameters.properties.edits;
    expect(editsSchema.type).toBe('array');
    expect(editsSchema.items).toBeDefined();
    expect(editsSchema.items.required).toContain('path');
    expect(editsSchema.items.required).toContain('old_text');
    expect(editsSchema.items.required).toContain('new_text');
  });
});

describe('backend tool schemas', () => {
  it('keeps backend tools hidden unless feature flag and control secret are set', () => {
    delete process.env.FEATURE_AI_BACKEND_TOOLS;
    delete process.env.CONTROL_PLANE_SECRET;
    expect(getBackendToolDefinitions()).toEqual([]);

    process.env.FEATURE_AI_BACKEND_TOOLS = '1';
    expect(getBackendToolDefinitions()).toEqual([]);

    process.env.CONTROL_PLANE_SECRET = 'secret';
    expect(getBackendToolDefinitions().map((t: any) => t.function.name)).toEqual([
      'backend_provision',
      'backend_create_table',
      'backend_seed',
      'backend_query',
    ]);
  });

  it('defines backend_create_table with explicit table, access, and column schema', () => {
    const createTable = BACKEND_TOOL_DEFINITIONS.find((t: any) => t.function.name === 'backend_create_table') as any;
    expect(createTable).toBeDefined();
    expect(createTable.function.parameters.required).toEqual(['name', 'columns']);
    expect(createTable.function.parameters.properties.read.enum).toEqual(['public', 'auth']);
    expect(createTable.function.parameters.properties.write.enum).toEqual(['public', 'auth']);
    expect(createTable.function.parameters.properties.columns.items.required).toEqual(['name', 'type']);
  });
});

describe('PARALLEL_SAFE_TOOLS', () => {
  it('should be a Set', () => {
    expect(PARALLEL_SAFE_TOOLS).toBeInstanceOf(Set);
  });

  it('should include read-only tools', () => {
    expect(PARALLEL_SAFE_TOOLS.has('read_file')).toBe(true);
    expect(PARALLEL_SAFE_TOOLS.has('list_files')).toBe(true);
    expect(PARALLEL_SAFE_TOOLS.has('search_files')).toBe(true);
    expect(PARALLEL_SAFE_TOOLS.has('web_search')).toBe(true);
    expect(PARALLEL_SAFE_TOOLS.has('backend_query')).toBe(true);
  });

  it('should NOT include mutating tools', () => {
    expect(PARALLEL_SAFE_TOOLS.has('shell')).toBe(false);
    expect(PARALLEL_SAFE_TOOLS.has('write_file')).toBe(false);
    expect(PARALLEL_SAFE_TOOLS.has('edit_file')).toBe(false);
    expect(PARALLEL_SAFE_TOOLS.has('multi_edit')).toBe(false);
  });
});
