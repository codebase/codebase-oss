// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildStaleChunkFallbackHref,
  buildStaleChunkReloadUrl,
  CHUNK_RELOAD_QUERY_KEY,
  CHUNK_RELOAD_SOURCE_STORAGE_KEY,
  CHUNK_RELOAD_STORAGE_KEY,
  isChunkLoadError,
  reloadOnceForStaleChunk,
} from '../chunkLoadRecovery';

describe('chunkLoadRecovery', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects stale Next chunk failures from errors and script events', () => {
    expect(isChunkLoadError(Object.assign(new Error('Loading chunk app-pages failed.'), { name: 'ChunkLoadError' }))).toBe(true);
    expect(isChunkLoadError({ target: { src: 'http://localhost:3000/_next/static/chunks/app.js' } })).toBe(true);
    expect(isChunkLoadError(new Error('regular runtime error'))).toBe(false);
    expect(isChunkLoadError({
      name: 'Error',
      message: 'Could not find public function for deploy:listConnections',
      stack: 'Error: request failed\n at https://codebase.design/_next/static/chunks/app.js:1:100',
    })).toBe(false);
    expect(isChunkLoadError({
      name: 'TypeError',
      message: 'Importing a module script failed',
    })).toBe(true);
  });

  it('reloads once within the cooldown window', () => {
    const replace = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, href: 'https://codebase.design/workspace/project-1?create=1#preview', replace },
      writable: true,
    });

    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    expect(reloadOnceForStaleChunk({ source: 'test-boundary' })).toBe(true);
    expect(replace).toHaveBeenCalledWith(
      'https://codebase.design/workspace/project-1?create=1&__codebase_reload=1000#preview',
    );
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBe('1000');
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_SOURCE_STORAGE_KEY)).toBe('test-boundary');

    expect(reloadOnceForStaleChunk({ source: 'test-boundary' })).toBe(false);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('lets an explicit user action bypass the automatic reload cooldown', () => {
    const replace = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, href: 'https://codebase.design/workspace/project-1', replace },
      writable: true,
    });

    vi.spyOn(Date, 'now').mockReturnValueOnce(1_000).mockReturnValueOnce(1_001);
    expect(reloadOnceForStaleChunk({ source: 'automatic' })).toBe(true);
    expect(reloadOnceForStaleChunk({ source: 'reload-button', force: true })).toBe(true);
    expect(replace).toHaveBeenNthCalledWith(
      2,
      'https://codebase.design/workspace/project-1?__codebase_reload=1001',
    );
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_SOURCE_STORAGE_KEY)).toBe('reload-button');
  });

  it('replaces an earlier recovery token without disturbing the route or hash', () => {
    const recovered = buildStaleChunkReloadUrl(
      `https://codebase.design/workspace/project-1?${CHUNK_RELOAD_QUERY_KEY}=10&create=1#preview`,
      20,
    );

    expect(recovered).toBe(
      'https://codebase.design/workspace/project-1?__codebase_reload=20&create=1#preview',
    );
  });

  it('builds a native release-specific fallback href for an unhydrated boundary', () => {
    expect(buildStaleChunkFallbackHref('abc123')).toBe('?__codebase_reload=abc123');
    expect(buildStaleChunkFallbackHref('release with spaces')).toBe(
      '?__codebase_reload=release%20with%20spaces',
    );
    expect(buildStaleChunkFallbackHref('')).toBe('?__codebase_reload=manual');
  });

  it('uses a forced cache-busting reload on the workspace error surface', () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url));
    const routeBoundary = readFileSync(
      path.resolve(testDir, '../../app/(app)/workspace/error.tsx'),
      'utf8',
    );

    expect(routeBoundary).toContain("source: 'workspace-route-reload-button'");
    expect(routeBoundary).toContain('force: true');
  });
});
