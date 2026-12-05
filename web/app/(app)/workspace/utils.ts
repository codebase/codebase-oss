/**
 * Workspace utility functions and constants
 */

/** crypto.randomUUID() requires a secure context (HTTPS). Fallback for HTTP. */
export function safeUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const ANON_ID_KEY = 'codebase_anon_id';

/** Check if a userId represents a non-authenticated user. */
export function isAnonymousUser(userId: string): boolean {
  return !userId || userId === 'anonymous' || userId.startsWith('anon_');
}

/**
 * Get or create a stable anonymous user ID persisted in localStorage.
 * Returns a string like `anon_<uuid>` unique to this browser.
 */
/** The anonymous id this browser used, if any — never mints one. */
export function getStoredAnonId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const id = localStorage.getItem(ANON_ID_KEY);
    return id && id.startsWith('anon_') ? id : null;
  } catch {
    return null;
  }
}

export function getOrCreateAnonId(): string {
  if (typeof window === 'undefined') return 'anonymous';
  try {
    let id = localStorage.getItem(ANON_ID_KEY);
    if (!id) {
      id = `anon_${safeUUID()}`;
      localStorage.setItem(ANON_ID_KEY, id);
    }
    return id;
  } catch {
    return 'anonymous';
  }
}

import * as React from 'react';
import { getBackendHttpBase, getBackendWsUrl } from '@/lib/backend';
import {
  IconFile, IconCode, IconFileText, IconPhoto,
  IconBrandCss3, IconBrandHtml5, IconBrandJavascript, IconSvg,
} from '@tabler/icons-react';
// Auth handled by next-auth — userId passed as parameter to getWsUrl
import type { FileInfo, FileTreeResult, SessionCache, ColorScheme } from './types';

// ─── Color system ─────────────────────────────────────────────────────
export function computeColors(isDark: boolean): ColorScheme {
  return {
    pageBg: isDark ? '#000' : '#eef0f4',
    panelBg: isDark ? '#0a0a0a' : '#fff',
    cardBg: isDark ? '#141414' : '#f0f0f0',
    border: isDark ? '#1e1e1e' : '#e0e0e0',
    borderStrong: isDark ? '#2a2a2a' : '#d0d0d0',
    text: isDark ? '#e5e5e5' : '#171717',
    textMuted: isDark ? '#737373' : '#a3a3a3',
    textSecondary: isDark ? '#a3a3a3' : '#525252',
    accent: isDark ? '#3b82f6' : '#2563eb',
    accentMuted: isDark ? '#0d1b2a' : '#dbeafe',
    accentBorder: isDark ? '#1a2a40' : '#93c5fd',
  };
}

// ─── WebSocket URL ────────────────────────────────────────────────────
// Delegates to the shared resolver — single source of truth (see lib/backend.ts).
export const getWebSocketUrl = async () => getBackendWsUrl();

// ─── HTTP base ────────────────────────────────────────────────────────
// Re-export from shared lib — single source of truth
export { getBackendHttpBase, getBackendWsUrl };

// ─── Session cache ────────────────────────────────────────────────────
export const CACHE_STALENESS_MS = 3_600_000; // 1 hour

export function readSessionCache(sessionId: string): SessionCache | null {
  try {
    const raw = localStorage.getItem(`codebase_session_cache_${sessionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionCache;
    if (Date.now() - parsed.timestamp > CACHE_STALENESS_MS) {
      localStorage.removeItem(`codebase_session_cache_${sessionId}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const SESSION_CACHE_PREFIX = 'codebase_session_cache_';
const MAX_SESSION_CACHES = 8; // keep only the most recent few; older ones reload from the server

/**
 * Evict accumulated session caches. Each project the user opens writes a
 * `codebase_session_cache_<id>` entry (messages, files, build state); they are
 * only cleared lazily on read, so across many projects they fill localStorage
 * and make every other setItem throw QuotaExceededError. Drop stale entries and
 * keep only the newest MAX_SESSION_CACHES. Returns how many keys were removed.
 */
export function pruneSessionCaches(keep: number = MAX_SESSION_CACHES): number {
  try {
    const entries: Array<{ key: string; ts: number }> = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(SESSION_CACHE_PREFIX)) continue;
      let ts = 0;
      try { ts = (JSON.parse(localStorage.getItem(key) || '{}') as SessionCache)?.timestamp ?? 0; } catch { ts = 0; }
      entries.push({ key, ts });
    }
    const now = Date.now();
    const removed: string[] = [];
    // Stale entries first.
    for (const e of entries) {
      if (now - e.ts > CACHE_STALENESS_MS) removed.push(e.key);
    }
    // Then trim the freshest survivors down to `keep`.
    const survivors = entries.filter((e) => !removed.includes(e.key)).sort((a, b) => b.ts - a.ts);
    for (const e of survivors.slice(Math.max(0, keep))) removed.push(e.key);
    for (const key of removed) {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
    }
    return removed.length;
  } catch {
    return 0;
  }
}

export function writeSessionCache(sessionId: string, data: SessionCache): void {
  const key = `${SESSION_CACHE_PREFIX}${sessionId}`;
  const payload = JSON.stringify(data);
  try {
    localStorage.setItem(key, payload);
  } catch {
    // Full: prune old caches and retry once before giving up.
    pruneSessionCaches();
    try { localStorage.setItem(key, payload); } catch { /* still full — skip caching */ }
  }
}

export function clearSessionCache(sessionId: string): void {
  try {
    localStorage.removeItem(`codebase_session_cache_${sessionId}`);
  } catch {
    // silently ignore
  }
}

// ─── File utilities ───────────────────────────────────────────────────
export const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.avif']);
export const SVG_EXT = '.svg';
export const DIAGRAM_EXTENSIONS = new Set(['.mmd', '.mermaid']);

export function getFileExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

export function isImageFile(name: string): boolean {
  return IMAGE_EXTS.has(getFileExt(name));
}

export function isSvgFile(name: string): boolean {
  return getFileExt(name) === SVG_EXT;
}

export function isDiagramFile(name: string): boolean {
  return DIAGRAM_EXTENSIONS.has(getFileExt(name));
}

export function hasMermaidBlocks(content: string): boolean {
  return /^```mermaid\s*$/m.test(content);
}

export const EXT_TO_LANG: Record<string, string> = {
  '.js': 'javascript', '.mjs': 'javascript', '.jsx': 'jsx',
  '.ts': 'typescript', '.tsx': 'tsx',
  '.html': 'html', '.htm': 'html',
  '.css': 'css', '.scss': 'scss',
  '.json': 'json', '.md': 'markdown',
  '.py': 'python', '.sh': 'bash', '.yml': 'yaml', '.yaml': 'yaml',
  '.xml': 'xml', '.svg': 'xml', '.txt': 'text',
  '.mmd': 'mermaid', '.mermaid': 'mermaid',
};

export function detectLanguage(fileName: string): string {
  const ext = fileName.substring(fileName.lastIndexOf('.')).toLowerCase();
  return EXT_TO_LANG[ext] || 'text';
}

// ─── File tree ────────────────────────────────────────────────────────
export function buildFileTree(fileList: FileInfo[]): FileTreeResult {
  type Node = { value: string; label: string; children?: Node[] };
  const root: Node[] = [];
  const dirMap = new Map<string, Node>();
  const fileMap = new Map<string, FileInfo>();

  const sorted = [...fileList].sort((a, b) => {
    const aDepth = a.path.split('/').length;
    const bDepth = b.path.split('/').length;
    if (aDepth !== bDepth) return aDepth - bDepth;
    return a.path.localeCompare(b.path);
  });

  for (const file of sorted) {
    const parts = file.path.split('/');
    let currentLevel = root;
    let currentPath = '';

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] ?? '';
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      if (isLast) {
        currentLevel.push({ value: file.path, label: part });
        fileMap.set(file.path, file);
      } else {
        let dirNode = dirMap.get(currentPath);
        if (!dirNode) {
          dirNode = { value: currentPath, label: part, children: [] };
          dirMap.set(currentPath, dirNode);
          currentLevel.push(dirNode);
        }
        currentLevel = dirNode.children!;
      }
    }
  }
  return { tree: root, fileMap };
}

// ─── File icons ───────────────────────────────────────────────────────
export function getFileIcon(name: string, color: string, size = 16) {
  const ext = getFileExt(name);
  if (ext === '.html' || ext === '.htm') return React.createElement(IconBrandHtml5, { size, color: '#e34c26' });
  if (ext === '.css') return React.createElement(IconBrandCss3, { size, color: '#264de4' });
  if (ext === '.js' || ext === '.mjs') return React.createElement(IconBrandJavascript, { size, color: '#f0db4f' });
  if (ext === SVG_EXT) return React.createElement(IconSvg, { size, color: '#ffb13b' });
  if (IMAGE_EXTS.has(ext)) return React.createElement(IconPhoto, { size, color: '#22d3ee' });
  if (ext === '.json') return React.createElement(IconCode, { size, color: '#a78bfa' });
  if (DIAGRAM_EXTENSIONS.has(ext)) return React.createElement(IconCode, { size, color: '#22d3ee' });
  if (ext === '.md' || ext === '.txt') return React.createElement(IconFileText, { size, color });
  return React.createElement(IconFile, { size, color });
}

// ─── Chat message markdown renderer ──────────────────────────────────
export const renderChatMarkdown = (md: string, isDark: boolean): string => {
  const codeBg = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)';
  const codeBorder = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
  const monoFont = "Monaco, Menlo, Consolas, 'Courier New', monospace";
  const listBulletColor = isDark ? '#555' : '#bbb';
  const headingColor = isDark ? '#e5e5e5' : '#171717';

  const escaped = md.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  return escaped
    // Fenced code blocks
    .replace(/```[\s\S]*?```/g, (match) => {
      const code = match.replace(/^```\w*\n?/, '').replace(/\n?```$/, '');
      return `<pre style="background:${codeBg};border:1px solid ${codeBorder};border-radius:6px;padding:8px 12px;font-family:${monoFont};font-size:11px;line-height:1.5;overflow-x:auto;margin:6px 0;white-space:pre-wrap;word-break:break-all;">${code}</pre>`;
    })
    // Headings (## and ### only for chat context)
    .replace(/^### (.+)$/gm, `<div style="font-size:0.9em;font-weight:600;margin:0.6em 0 0.25em 0;color:${headingColor};">$1</div>`)
    .replace(/^## (.+)$/gm, `<div style="font-size:0.95em;font-weight:600;margin:0.7em 0 0.3em 0;color:${headingColor};">$1</div>`)
    // Bold + italic
    .replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:600;">$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    // Inline code
    .replace(/`([^`]+)`/g, `<code style="background:${codeBg};border:1px solid ${codeBorder};border-radius:4px;padding:1px 4px;font-family:${monoFont};font-size:0.85em;">$1</code>`)
    // Numbered lists
    .replace(/^(\d+)\. (.+)$/gm, `<div style="margin:2px 0;padding-left:18px;position:relative;"><span style="position:absolute;left:0;color:${listBulletColor};">$1.</span>$2</div>`)
    // Bullet lists
    .replace(/^[-*] (.+)$/gm, `<div style="margin:2px 0;padding-left:14px;position:relative;"><span style="position:absolute;left:0;color:${listBulletColor};">•</span>$1</div>`)
    // Paragraphs
    .replace(/\n\n/g, '<div style="margin-top:8px;"></div>')
    .replace(/\n/g, '<br/>');
};

// ─── Monaco Editor utilities ──────────────────────────────────────────
const EXT_TO_MONACO: Record<string, string> = {
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript',
  '.html': 'html', '.htm': 'html',
  '.css': 'css', '.scss': 'scss', '.less': 'less',
  '.json': 'json', '.jsonc': 'jsonc',
  '.md': 'markdown', '.mdx': 'markdown',
  '.py': 'python', '.pyw': 'python',
  '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell',
  '.yml': 'yaml', '.yaml': 'yaml',
  '.xml': 'xml', '.svg': 'xml',
  '.sql': 'sql',
  '.graphql': 'graphql', '.gql': 'graphql',
  '.dockerfile': 'dockerfile',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.rb': 'ruby',
  '.php': 'php',
  '.c': 'c', '.h': 'c',
  '.cpp': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp',
  '.swift': 'swift',
  '.kt': 'kotlin', '.kts': 'kotlin',
  '.r': 'r',
  '.lua': 'lua',
  '.toml': 'ini',
  '.ini': 'ini',
  '.env': 'ini',
  '.mmd': 'markdown',
  '.mermaid': 'markdown',
  '.txt': 'plaintext',
};

export function detectMonacoLanguage(fileName: string): string {
  // Handle special filenames
  const base = fileName.toLowerCase();
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile' || base === 'justfile') return 'makefile';
  if (base === '.gitignore' || base === '.dockerignore') return 'ignore';
  if (base === '.env' || base.startsWith('.env.')) return 'ini';

  const ext = getFileExt(fileName);
  return EXT_TO_MONACO[ext] || 'plaintext';
}

export function getModifiedFileCount(modifiedFiles: Map<string, string>): number {
  return modifiedFiles.size;
}

// ─── Project name generator ──────────────────────────────────────────
const ADJECTIVES = [
  'vivid', 'swift', 'bold', 'calm', 'deep', 'fair', 'keen', 'warm',
  'bright', 'quick', 'smart', 'crisp', 'fresh', 'cool', 'sleek',
  'prime', 'noble', 'agile', 'lucid', 'rapid', 'sharp', 'clear',
  'grand', 'light', 'pure', 'dark', 'soft', 'wild', 'neat', 'fine',
];
const NOUNS = [
  'craft', 'spark', 'forge', 'bloom', 'quest', 'drift', 'pulse',
  'wave', 'beam', 'gate', 'flux', 'reef', 'peak', 'core', 'edge',
  'node', 'mesh', 'orb', 'arc', 'prism', 'vault', 'nexus', 'grid',
  'hive', 'lens', 'dock', 'helm', 'sail', 'cove', 'pine',
];

/**
 * Generate a deterministic-looking but unique project name.
 * Format: `adjective-noun-shortUUID` e.g. `vivid-craft-e9dc85d3`
 */
export function generateProjectName(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)]!;
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)]!;
  const uuid = safeUUID().split('-')[0]!; // first 8 chars
  return `${adj}-${noun}-${uuid}`;
}

// ─── Multiplayer identity (Q-55 Phase 0) ────────────────────────────

/**
 * Simple string hash that returns a stable 32-bit integer.
 * Used for deterministic display name and color assignment.
 */
function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return hash;
}

/**
 * Generate a deterministic human-friendly display name from an anonymous
 * user ID. Same input always produces the same name (stable across
 * reconnects, page reloads, and different clients).
 *
 * Format: "Adjective Noun" e.g. "Swift Prism", "Calm Reef"
 */
export function generateAnonDisplayName(id: string): string {
  const h = hashCode(id || 'anonymous');
  const adj = ADJECTIVES[Math.abs(h) % ADJECTIVES.length]!;
  const noun = NOUNS[Math.abs(h >> 8) % NOUNS.length]!;
  return `${adj[0]!.toUpperCase()}${adj.slice(1)} ${noun[0]!.toUpperCase()}${noun.slice(1)}`;
}

export const AVATAR_PALETTE = [
  '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899',
  '#14b8a6', '#f43f5e', '#6366f1', '#84cc16',
] as const;

/**
 * Assign a deterministic avatar color from the palette. Same userId
 * always gets the same color across sessions and devices.
 */
export function assignAvatarColor(userId: string): string {
  return AVATAR_PALETTE[Math.abs(hashCode(userId)) % AVATAR_PALETTE.length]!;
}
