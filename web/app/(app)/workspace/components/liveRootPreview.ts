import type { FileInfo } from '../types';

const LIVE_ROOT_PATHS = new Set([
  'src/App.tsx',
  'src/App.jsx',
  'src/App.js',
]);

export interface LiveRootFile {
  path: string;
  content: string;
}

export function getLiveRootFile(files: FileInfo[]): LiveRootFile | undefined {
  const root = files.find((file) => LIVE_ROOT_PATHS.has(file.path.replace(/^\.\//, '')));
  if (typeof root?.content !== 'string') return undefined;

  return {
    path: root.path.replace(/^\.\//, ''),
    content: root.content,
  };
}

export function getLiveRootContent(files: FileInfo[]): string | undefined {
  return getLiveRootFile(files)?.content;
}

export function getLiveRootModuleUrl(previewUrl: string, rootPath: string): string {
  return `${previewUrl.replace(/\/?$/, '/')}${rootPath.replace(/^\//, '')}`;
}

export function shouldRefreshLiveRoot({
  baselineContent,
  currentContent,
  previewReady,
  alreadyRefreshed,
}: {
  baselineContent: string | undefined;
  currentContent: string | undefined;
  previewReady: boolean;
  alreadyRefreshed: boolean;
}): boolean {
  return previewReady
    && !alreadyRefreshed
    && typeof currentContent === 'string'
    && currentContent !== baselineContent;
}
