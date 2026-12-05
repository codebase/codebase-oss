import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error -- plain JS module
import { localPreviewUrl } from '../agent/nativeStream/postBuildPreview.js';

describe('post-build preview URL', () => {
  it('smokes a namespaced Next preview at its configured base path', () => {
    const getBasePath = vi.fn().mockReturnValue('/preview/project-next');

    expect(localPreviewUrl({
      projectId: 'project-next',
      port: 9001,
      getBasePath,
    })).toBe('http://127.0.0.1:9001/preview/project-next/');
    expect(getBasePath).toHaveBeenCalledWith('project-next');
  });

  it('keeps legacy and backend previews rooted at slash', () => {
    expect(localPreviewUrl({
      projectId: 'project-node',
      port: 9002,
      getBasePath: () => '',
    })).toBe('http://127.0.0.1:9002/');
  });

  it('does not duplicate a trailing slash from the server contract', () => {
    expect(localPreviewUrl({
      projectId: 'project-next',
      port: 9003,
      getBasePath: () => '/preview/project-next/',
    })).toBe('http://127.0.0.1:9003/preview/project-next/');
  });
});
