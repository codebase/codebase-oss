// @vitest-environment jsdom
/**
 * Unit tests for wsHandlers/fileHandlers.ts
 * Tier 2 — WS handlers tested with mock context
 */
import { describe, it, expect, vi } from 'vitest';
import { createMockContext } from './mockContext';
import {
  handleProjectCreated,
  handleFileCreated,
  handleSpecCreated,
  handleChunk,
} from '../fileHandlers';

describe('handleProjectCreated', () => {
  it('persists the confirmed session before navigation can remount the workspace', () => {
    const uuid = '00000000-0000-4000-8000-000000000002';
    const ctx = createMockContext({ sessionIdRef: { current: 'active-build-session' } });
    ctx.navigateToWorkspace = vi.fn(() => {
      expect(localStorage.getItem(`codebase_projectSession_${uuid}`)).toBe('active-build-session');
    });
    handleProjectCreated({ projectId: '00000000', projectUuid: uuid }, ctx);
    expect(ctx.navigateToWorkspace).toHaveBeenCalledWith(uuid);
  });

  it('sets project identity, prefers the human name, and canonicalizes the route', () => {
    const ctx = createMockContext();
    handleProjectCreated({
      projectId: 'p1',
      projectUuid: '00000000-0000-4000-8000-000000000001',
      projectName: 'finance-dashboard',
      displayName: 'finance-dashboard-p1',
    }, ctx);
    expect(ctx.setProjectId).toHaveBeenCalledWith('p1');
    expect(ctx.setAppName).toHaveBeenCalledWith('finance-dashboard');
    expect(ctx.navigateToWorkspace).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000001');
  });

  it('should extract projectId from nested project object', () => {
    const ctx = createMockContext();
    handleProjectCreated({ project: { id: 'p2' }, projectName: 'App 2' }, ctx);
    expect(ctx.setProjectId).toHaveBeenCalledWith('p2');
    expect(ctx.setAppName).toHaveBeenCalledWith('App 2');
  });

  it('should handle missing projectId gracefully', () => {
    const ctx = createMockContext();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    handleProjectCreated({}, ctx);
    expect(ctx.setProjectId).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('should store projectId in localStorage', () => {
    const ctx = createMockContext();
    handleProjectCreated({ projectId: 'p3' }, ctx);
    expect(localStorage.getItem('codebase_projectId')).toBe('p3');
  });
});

describe('handleFileCreated', () => {
  it('should add new file to files list', () => {
    const ctx = createMockContext();
    handleFileCreated({ fileName: 'App.tsx' }, ctx);
    expect(ctx.setFiles).toHaveBeenCalled();
    expect(ctx.addLog).toHaveBeenCalledWith('file', 'App.tsx');
  });

  it('should trigger preview resolution for index.html', () => {
    const ctx = createMockContext();
    handleFileCreated({ fileName: 'index.html', projectId: 'p1' }, ctx);
    expect(ctx.setProjectId).toHaveBeenCalled();
  });

  it('should populate plan markdown when plan.md has content', () => {
    const ctx = createMockContext();
    handleFileCreated({ fileName: 'plan.md', content: '# My Plan' }, ctx);
    expect(ctx.setPlanMarkdown).toHaveBeenCalledWith('# My Plan');
  });

  it('should handle nested path names correctly', () => {
    const ctx = createMockContext();
    handleFileCreated({ fileName: 'src/components/Header.tsx' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('file', 'src/components/Header.tsx');
  });

  it.each(['scaffold-vanilla', 'scaffold-vanilla-minimal'])(
    'keeps the starter preview stable while %s source writes are incomplete',
    (scaffoldId) => {
      const ctx = createMockContext();
      handleFileCreated({ fileName: 'src/pages/dashboard.js', scaffoldId }, ctx);
      expect(ctx.setPreviewRefreshKey).not.toHaveBeenCalled();
    },
  );

  it('does not refresh static previews for metadata, build output, or non-static scaffolds', () => {
    const ctx = createMockContext();
    handleFileCreated({ fileName: 'plan.md', scaffoldId: 'scaffold-vanilla' }, ctx);
    handleFileCreated({ fileName: 'dist/index.html', scaffoldId: 'scaffold-vanilla' }, ctx);
    handleFileCreated({ fileName: 'src/App.tsx', scaffoldId: 'scaffold-react' }, ctx);
    expect(ctx.setPreviewRefreshKey).not.toHaveBeenCalled();
  });

  it('should not crash when fileName is missing', () => {
    const ctx = createMockContext();
    expect(() => handleFileCreated({}, ctx)).not.toThrow();
    expect(ctx.addLog).not.toHaveBeenCalled();
  });
});

describe('handleSpecCreated', () => {
  it('should append spec message to messages array', () => {
    const ctx = createMockContext();
    handleSpecCreated({ spec: { name: 'Auth' } }, ctx);
    expect(ctx.setMessages).toHaveBeenCalled();
    // Verify the setter was called with a function
    const setterFn = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Array<{ id: string; role: string; content: string; timestamp: string }>) => Array<{ id: string; role: string; content: string; timestamp: string }>;
    const result = setterFn([]);
    expect(result.length).toBe(1);
    expect(result[0]!.role).toBe('assistant');
    expect(JSON.parse(result[0]!.content).type).toBe('spec');
  });
});

describe('handleChunk', () => {
  it('should accumulate text to currentResponse ref', () => {
    const ctx = createMockContext();
    handleChunk({ text: 'Hello ' }, ctx);
    expect(ctx.currentResponse.current).toBe('Hello ');
    handleChunk({ text: 'World' }, ctx);
    expect(ctx.currentResponse.current).toBe('Hello World');
  });

  it('should update currentOutput with accumulated text', () => {
    const ctx = createMockContext();
    handleChunk({ text: 'chunk1' }, ctx);
    expect(ctx.setCurrentOutput).toHaveBeenCalledWith('chunk1');
  });

  it('should ignore chunks without text', () => {
    const ctx = createMockContext();
    handleChunk({}, ctx);
    expect(ctx.currentResponse.current).toBe('');
    expect(ctx.setCurrentOutput).not.toHaveBeenCalled();
  });
});
