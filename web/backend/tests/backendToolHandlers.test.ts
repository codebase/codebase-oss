import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  provisionBackendMock,
  createTableMock,
  seedRowsMock,
  queryRowsMock,
} = vi.hoisted(() => ({
  provisionBackendMock: vi.fn(),
  createTableMock: vi.fn(),
  seedRowsMock: vi.fn(),
  queryRowsMock: vi.fn(),
}));

vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  provisionBackend: provisionBackendMock,
  createTable: createTableMock,
  seedRows: seedRowsMock,
  queryRows: queryRowsMock,
}));

// @ts-expect-error — plain JS module
import { createToolHandlers } from '../agent/toolHandlers.js';

describe('backend tool handlers', () => {
  beforeEach(() => {
    provisionBackendMock.mockReset();
    createTableMock.mockReset();
    seedRowsMock.mockReset();
    queryRowsMock.mockReset();
  });

  it('refuses backend tools without a project context', async () => {
    const handlers = createToolHandlers('/tmp/project');

    const result = await handlers.backend_provision({});

    expect(result).toContain('project context');
    expect(provisionBackendMock).not.toHaveBeenCalled();
  });

  it('provisions a backend for the bound project', async () => {
    provisionBackendMock.mockResolvedValueOnce({
      publicUrl: 'https://codebase.design/app-api/p1',
    });
    const session: Record<string, any> = {};
    const handlers = createToolHandlers('/tmp/project', { projectId: 'p1', session });

    const result = await handlers.backend_provision({});

    expect(provisionBackendMock).toHaveBeenCalledWith('p1');
    expect(session.backendUrl).toBe('https://codebase.design/app-api/p1');
    expect(result).toContain('/app-api/p1');
    expect(result).toContain('do NOT prefix with https://codebase.design');
  });

  it('creates a table after lazily provisioning the backend', async () => {
    provisionBackendMock.mockResolvedValueOnce({
      publicUrl: 'https://codebase.design/app-api/p1',
    });
    createTableMock.mockResolvedValueOnce({
      table: 'todos',
      columns: [
        { name: 'id', type: 'BLOB' },
        { name: 'created', type: 'INTEGER' },
        { name: 'title', type: 'TEXT' },
      ],
      recordApiBase: '/api/records/v1/todos',
    });
    const handlers = createToolHandlers('/tmp/project', { projectId: 'p1' });

    const result = await handlers.backend_create_table({
      name: 'todos',
      columns: [{ name: 'title', type: 'text', required: true }],
      read: 'public',
      write: 'public',
    });

    expect(createTableMock).toHaveBeenCalledWith({
      appId: 'p1',
      name: 'todos',
      columns: [{ name: 'title', type: 'text', required: true }],
      read: 'public',
      write: 'public',
    });
    expect(result).toContain('REST endpoint: /app-api/p1/api/records/v1/todos');
  });

  it('defaults table access to public/public to reduce tool-call friction', async () => {
    provisionBackendMock.mockResolvedValueOnce({
      publicUrl: 'https://codebase.design/app-api/p1',
    });
    createTableMock.mockResolvedValueOnce({
      table: 'todos',
      columns: [
        { name: 'id', type: 'BLOB' },
        { name: 'created', type: 'INTEGER' },
        { name: 'title', type: 'TEXT' },
      ],
      recordApiBase: '/api/records/v1/todos',
    });
    const handlers = createToolHandlers('/tmp/project', { projectId: 'p1' });

    await handlers.backend_create_table({
      name: 'todos',
      columns: [{ name: 'title', type: 'text' }],
    });

    expect(createTableMock).toHaveBeenCalledWith({
      appId: 'p1',
      name: 'todos',
      columns: [{ name: 'title', type: 'text' }],
      read: 'public',
      write: 'public',
    });
  });

  it('surfaces seed partial failures', async () => {
    seedRowsMock.mockResolvedValueOnce({
      inserted: 1,
      errors: [{ index: 1, error: '400: invalid row' }],
    });
    const handlers = createToolHandlers('/tmp/project', { projectId: 'p1' });

    const result = await handlers.backend_seed({
      table: 'todos',
      rows: [{ title: 'A' }, { title: null }],
    });

    expect(seedRowsMock).toHaveBeenCalledWith({
      appId: 'p1',
      table: 'todos',
      rows: [{ title: 'A' }, { title: null }],
    });
    expect(result).toContain('Seeded 1/2 row');
    expect(result).toContain('row 1: 400: invalid row');
  });

  it('formats backend query results', async () => {
    queryRowsMock.mockResolvedValueOnce({
      count: 1,
      rows: [{ title: 'A' }],
    });
    const handlers = createToolHandlers('/tmp/project', { projectId: 'p1' });

    const result = await handlers.backend_query({
      table: 'todos',
      filter: { done: 0 },
      limit: 10,
      order: '-created',
    });

    expect(queryRowsMock).toHaveBeenCalledWith({
      appId: 'p1',
      table: 'todos',
      filter: { done: 0 },
      limit: 10,
      order: '-created',
    });
    expect(result).toContain('Got 1 row');
    expect(result).toContain('"title": "A"');
  });
});
