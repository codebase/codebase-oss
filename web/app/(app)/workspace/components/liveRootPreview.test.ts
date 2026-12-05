import { describe, expect, it } from 'vitest';
import type { FileInfo } from '../types';
import {
  getLiveRootContent,
  getLiveRootFile,
  getLiveRootModuleUrl,
  shouldRefreshLiveRoot,
} from './liveRootPreview';

const file = (path: string, content?: string): FileInfo => ({
  path,
  name: path.split('/').at(-1) || path,
  type: 'file',
  content,
});

describe('getLiveRootContent', () => {
  it.each(['src/App.tsx', 'src/App.jsx', 'src/App.js'])(
    'returns streamed content for the live framework root %s',
    (path) => {
      expect(getLiveRootContent([file('src/lib/data.ts', 'support'), file(path, 'custom root')]))
        .toBe('custom root');
    },
  );

  it('normalizes a leading relative marker', () => {
    expect(getLiveRootContent([file('./src/App.tsx', 'custom root')])).toBe('custom root');
  });

  it('ignores support files and roots without streamed content', () => {
    expect(getLiveRootContent([
      file('src/components/Header.tsx', 'support'),
      file('src/App.tsx'),
    ])).toBeUndefined();
  });
});

describe('live root module readiness', () => {
  it('returns the normalized path and streamed content together', () => {
    expect(getLiveRootFile([file('./src/App.tsx', 'custom root')])).toEqual({
      path: 'src/App.tsx',
      content: 'custom root',
    });
  });

  it.each([
    ['/preview/example/', 'src/App.tsx', '/preview/example/src/App.tsx'],
    ['/preview/example', '/src/App.jsx', '/preview/example/src/App.jsx'],
  ])('builds the proxied module URL from %s and %s', (previewUrl, rootPath, expected) => {
    expect(getLiveRootModuleUrl(previewUrl, rootPath)).toBe(expected);
  });
});

describe('shouldRefreshLiveRoot', () => {
  it('allows the first changed root after the preview is ready', () => {
    expect(shouldRefreshLiveRoot({
      baselineContent: 'starter',
      currentContent: 'custom app',
      previewReady: true,
      alreadyRefreshed: false,
    })).toBe(true);
  });

  it.each([
    { baselineContent: 'same', currentContent: 'same', previewReady: true, alreadyRefreshed: false },
    { baselineContent: 'starter', currentContent: undefined, previewReady: true, alreadyRefreshed: false },
    { baselineContent: 'starter', currentContent: 'custom app', previewReady: false, alreadyRefreshed: false },
    { baselineContent: 'starter', currentContent: 'custom app', previewReady: true, alreadyRefreshed: true },
  ])('rejects an ineligible refresh %#', (input) => {
    expect(shouldRefreshLiveRoot(input)).toBe(false);
  });
});
