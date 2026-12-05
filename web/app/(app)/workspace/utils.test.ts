/**
 * Tier 1 Pure Function Tests — workspace/utils.ts
 * No mocking needed — these are all side-effect-free functions.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  computeColors,
  readSessionCache,
  writeSessionCache,
  clearSessionCache,
  CACHE_STALENESS_MS,
  getFileExt,
  isImageFile,
  isSvgFile,
  isDiagramFile,
  hasMermaidBlocks,
  detectLanguage,
  buildFileTree,
  detectMonacoLanguage,
  renderChatMarkdown,
  generateProjectName,
  getModifiedFileCount,
  pruneSessionCaches,
} from './utils';
import type { FileInfo, SessionCache } from './types';

// ═══════════════════════════════════════════════════════════════════════
// computeColors
// ═══════════════════════════════════════════════════════════════════════
describe('computeColors', () => {
  it('returns dark mode colors when isDark is true', () => {
    const c = computeColors(true);
    expect(c.pageBg).toBe('#000');
    expect(c.panelBg).toBe('#0a0a0a');
    expect(c.accent).toBe('#3b82f6');
    expect(c.text).toBe('#e5e5e5');
  });

  it('returns light mode colors when isDark is false', () => {
    const c = computeColors(false);
    expect(c.pageBg).toBe('#eef0f4');
    expect(c.panelBg).toBe('#fff');
    expect(c.accent).toBe('#2563eb');
    expect(c.text).toBe('#171717');
  });

  it('includes all required ColorScheme keys', () => {
    const c = computeColors(true);
    const keys = ['pageBg', 'panelBg', 'cardBg', 'border', 'borderStrong',
                  'text', 'textMuted', 'textSecondary', 'accent', 'accentMuted', 'accentBorder'];
    for (const key of keys) {
      expect(c).toHaveProperty(key);
      expect(typeof (c as unknown as Record<string, unknown>)[key]).toBe('string');
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Session cache
// ═══════════════════════════════════════════════════════════════════════
describe('Session cache', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returns null for non-existent session', () => {
    expect(readSessionCache('nonexistent')).toBeNull();
  });

  it('writes and reads session data', () => {
    const cache: SessionCache = {
      messages: [],
      files: [],
      activeTab: 'chat',
      buildCompleted: false,
      projectId: 'test-project',
      devServerUrl: null,
      appName: '',
      planMarkdown: null,
      timestamp: Date.now(),
    };
    writeSessionCache('test-session', cache);
    const result = readSessionCache('test-session');
    expect(result).not.toBeNull();
    expect(result!.projectId).toBe('test-project');
  });

  it('returns null for stale cache', () => {
    const cache: SessionCache = {
      messages: [],
      files: [],
      activeTab: 'chat',
      buildCompleted: false,
      projectId: 'test-project',
      devServerUrl: null,
      appName: '',
      planMarkdown: null,
      timestamp: Date.now() - CACHE_STALENESS_MS - 1000,
    };
    localStorage.setItem('codebase_session_cache_stale', JSON.stringify(cache));
    expect(readSessionCache('stale')).toBeNull();
  });

  it('clears session cache', () => {
    const cache: SessionCache = {
      messages: [],
      files: [],
      activeTab: 'chat',
      buildCompleted: false,
      projectId: 'test',
      devServerUrl: null,
      appName: '',
      planMarkdown: null,
      timestamp: Date.now(),
    };
    writeSessionCache('to-clear', cache);
    expect(readSessionCache('to-clear')).not.toBeNull();
    clearSessionCache('to-clear');
    expect(readSessionCache('to-clear')).toBeNull();
  });
});

describe('pruneSessionCaches', () => {
  const mk = (id: string, ts: number) => {
    const cache: SessionCache = {
      messages: [], files: [], activeTab: 'chat', buildCompleted: false,
      projectId: id, devServerUrl: null, appName: '', planMarkdown: null, timestamp: ts,
    };
    localStorage.setItem(`codebase_session_cache_${id}`, JSON.stringify(cache));
  };

  beforeEach(() => localStorage.clear());

  it('evicts stale caches and keeps only the newest survivors', () => {
    const now = Date.now();
    mk('stale', now - CACHE_STALENESS_MS - 1000);
    mk('old', now - 30_000);
    mk('mid', now - 20_000);
    mk('new', now - 10_000);
    localStorage.setItem('codebase_model', 'keep-me'); // unrelated key must survive

    const removed = pruneSessionCaches(2);

    expect(removed).toBe(2); // stale + the oldest survivor ('old')
    expect(localStorage.getItem('codebase_session_cache_stale')).toBeNull();
    expect(localStorage.getItem('codebase_session_cache_old')).toBeNull();
    expect(localStorage.getItem('codebase_session_cache_mid')).not.toBeNull();
    expect(localStorage.getItem('codebase_session_cache_new')).not.toBeNull();
    expect(localStorage.getItem('codebase_model')).toBe('keep-me');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// File utilities
// ═══════════════════════════════════════════════════════════════════════
describe('getFileExt', () => {
  it('extracts extension from filename', () => {
    expect(getFileExt('index.html')).toBe('.html');
    expect(getFileExt('App.tsx')).toBe('.tsx');
    expect(getFileExt('style.module.css')).toBe('.css');
  });

  it('returns empty string for files without extension', () => {
    expect(getFileExt('Dockerfile')).toBe('');
    expect(getFileExt('Makefile')).toBe('');
  });

  it('lowercases the extension', () => {
    expect(getFileExt('README.MD')).toBe('.md');
    expect(getFileExt('image.PNG')).toBe('.png');
  });
});

describe('isImageFile', () => {
  it('returns true for image extensions', () => {
    expect(isImageFile('photo.png')).toBe(true);
    expect(isImageFile('photo.jpg')).toBe(true);
    expect(isImageFile('photo.jpeg')).toBe(true);
    expect(isImageFile('photo.gif')).toBe(true);
    expect(isImageFile('photo.webp')).toBe(true);
    expect(isImageFile('photo.ico')).toBe(true);
    expect(isImageFile('photo.avif')).toBe(true);
  });

  it('returns false for non-image extensions', () => {
    expect(isImageFile('script.js')).toBe(false);
    expect(isImageFile('style.css')).toBe(false);
    expect(isImageFile('icon.svg')).toBe(false); // SVG is separate
  });
});

describe('isSvgFile', () => {
  it('returns true for .svg files', () => {
    expect(isSvgFile('icon.svg')).toBe(true);
    expect(isSvgFile('logo.SVG')).toBe(true); // case insensitive via getFileExt
  });

  it('returns false for non-svg files', () => {
    expect(isSvgFile('image.png')).toBe(false);
  });
});

describe('isDiagramFile', () => {
  it('detects diagram extensions', () => {
    expect(isDiagramFile('flow.mmd')).toBe(true);
    expect(isDiagramFile('diagram.mermaid')).toBe(true);
    expect(isDiagramFile('script.js')).toBe(false);
  });
});

describe('hasMermaidBlocks', () => {
  it('detects mermaid code blocks', () => {
    expect(hasMermaidBlocks('# Doc\n```mermaid\nflowchart TD\n```')).toBe(true);
  });

  it('returns false for no mermaid blocks', () => {
    expect(hasMermaidBlocks('```js\nconsole.log("hi")\n```')).toBe(false);
  });
});

describe('detectLanguage', () => {
  it('maps known extensions to languages', () => {
    expect(detectLanguage('app.tsx')).toBe('tsx');
    expect(detectLanguage('style.css')).toBe('css');
    expect(detectLanguage('config.json')).toBe('json');
    expect(detectLanguage('readme.md')).toBe('markdown');
    expect(detectLanguage('server.py')).toBe('python');
  });

  it('returns "text" for unknown extensions', () => {
    expect(detectLanguage('data.xyz')).toBe('text');
    expect(detectLanguage('Dockerfile')).toBe('text');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// buildFileTree
// ═══════════════════════════════════════════════════════════════════════
describe('buildFileTree', () => {
  it('returns empty tree for empty file list', () => {
    const result = buildFileTree([]);
    expect(result.tree).toEqual([]);
    expect(result.fileMap.size).toBe(0);
  });

  it('creates flat tree for root-level files', () => {
    const files: FileInfo[] = [
      { name: 'index.html', path: 'index.html', type: 'file' },
      { name: 'style.css', path: 'style.css', type: 'file' },
    ];
    const result = buildFileTree(files);
    expect(result.tree).toHaveLength(2);
    expect(result.tree[0]!.value).toBe('index.html');
    expect(result.fileMap.size).toBe(2);
  });

  it('creates nested tree for files in directories', () => {
    const files: FileInfo[] = [
      { name: 'App.tsx', path: 'src/App.tsx', type: 'file' },
      { name: 'index.tsx', path: 'src/index.tsx', type: 'file' },
      { name: 'package.json', path: 'package.json', type: 'file' },
    ];
    const result = buildFileTree(files);
    // Root should have 'src' dir + 'package.json' file
    expect(result.tree).toHaveLength(2);
    const srcDir = result.tree.find(n => n.value === 'src');
    expect(srcDir).toBeDefined();
    expect(srcDir!.children).toHaveLength(2);
  });

  it('maps file paths to FileInfo objects', () => {
    const files: FileInfo[] = [
      { name: 'App.tsx', path: 'src/App.tsx', type: 'file', content: 'export default' },
    ];
    const result = buildFileTree(files);
    expect(result.fileMap.get('src/App.tsx')!.content).toBe('export default');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// detectMonacoLanguage
// ═══════════════════════════════════════════════════════════════════════
describe('detectMonacoLanguage', () => {
  it('maps standard extensions', () => {
    expect(detectMonacoLanguage('app.tsx')).toBe('typescript');
    expect(detectMonacoLanguage('style.css')).toBe('css');
    expect(detectMonacoLanguage('main.py')).toBe('python');
    expect(detectMonacoLanguage('app.go')).toBe('go');
    expect(detectMonacoLanguage('lib.rs')).toBe('rust');
    expect(detectMonacoLanguage('query.sql')).toBe('sql');
    expect(detectMonacoLanguage('schema.graphql')).toBe('graphql');
  });

  it('handles special filenames', () => {
    expect(detectMonacoLanguage('Dockerfile')).toBe('dockerfile');
    expect(detectMonacoLanguage('Makefile')).toBe('makefile');
    expect(detectMonacoLanguage('.gitignore')).toBe('ignore');
    expect(detectMonacoLanguage('.env')).toBe('ini');
    expect(detectMonacoLanguage('.env.local')).toBe('ini');
  });

  it('returns plaintext for unknown extensions', () => {
    expect(detectMonacoLanguage('data.xyz')).toBe('plaintext');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// renderChatMarkdown
// ═══════════════════════════════════════════════════════════════════════
describe('renderChatMarkdown', () => {
  it('escapes HTML entities', () => {
    const result = renderChatMarkdown('<script>alert("xss")</script>', true);
    expect(result).toContain('&lt;script&gt;');
    expect(result).not.toContain('<script>');
  });

  it('renders inline code', () => {
    const result = renderChatMarkdown('Use `npm start`', true);
    expect(result).toContain('<code');
    expect(result).toContain('npm start');
  });

  it('renders bold text', () => {
    const result = renderChatMarkdown('This is **important**', true);
    expect(result).toContain('<strong');
    expect(result).toContain('important');
  });

  it('renders fenced code blocks', () => {
    const result = renderChatMarkdown('```\nconst x = 1;\n```', true);
    expect(result).toContain('<pre');
    expect(result).toContain('const x = 1;');
  });

  it('renders bullet lists', () => {
    const result = renderChatMarkdown('- Item A\n- Item B', true);
    expect(result).toContain('•');
    expect(result).toContain('Item A');
    expect(result).toContain('Item B');
  });

  it('renders numbered lists', () => {
    const result = renderChatMarkdown('1. First\n2. Second', true);
    expect(result).toContain('1.');
    expect(result).toContain('2.');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// generateProjectName
// ═══════════════════════════════════════════════════════════════════════
describe('generateProjectName', () => {
  it('returns a name in adjective-noun-uuid format', () => {
    const name = generateProjectName();
    const parts = name.split('-');
    // Should have at least 3 parts (adj-noun-uuid8chars)
    expect(parts.length).toBeGreaterThanOrEqual(3);
  });

  it('generates unique names on subsequent calls', () => {
    const names = new Set(Array.from({ length: 10 }, () => generateProjectName()));
    // With random UUID, all 10 should be unique (unless freak collision)
    expect(names.size).toBeGreaterThanOrEqual(5);
  });

  it('uses lowercase characters only', () => {
    const name = generateProjectName();
    expect(name).toMatch(/^[a-z0-9-]+$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// getModifiedFileCount
// ═══════════════════════════════════════════════════════════════════════
describe('getModifiedFileCount', () => {
  it('returns 0 for empty map', () => {
    expect(getModifiedFileCount(new Map())).toBe(0);
  });

  it('returns correct count', () => {
    const map = new Map([['a.ts', 'content'], ['b.ts', 'content']]);
    expect(getModifiedFileCount(map)).toBe(2);
  });
});
