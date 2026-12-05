// Shared view helpers — DOM creation, markdown rendering, time + avatar
// derivation, fingerprints, slash-command parser, micro pub/sub. The
// extension intentionally avoids a UI framework, so this file plays the
// role of the small standard library that every surface (popup,
// sidepanel, options) reaches for.

import { docsUrl, DOCS_LINKS } from './docs';

// ─── DOM ────────────────────────────────────────────────────────────────────

export type Child = Node | string | number | false | null | undefined;
export type Attrs = Record<string, unknown> & {
  on?: Record<string, EventListenerOrEventListenerObject>;
  dataset?: Record<string, string>;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, raw] of Object.entries(attrs)) {
    if (raw == null || raw === false) continue;
    if (key === 'on' && typeof raw === 'object') {
      for (const [evt, fn] of Object.entries(raw as Record<string, EventListenerOrEventListenerObject>)) {
        el.addEventListener(evt, fn);
      }
      continue;
    }
    if (key === 'dataset' && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw as Record<string, string>)) {
        (el.dataset as DOMStringMap)[k] = v;
      }
      continue;
    }
    if (key === 'class' || key === 'className') {
      el.className = String(raw);
      continue;
    }
    if (key === 'style' && typeof raw === 'object') {
      Object.assign((el as HTMLElement).style, raw as Partial<CSSStyleDeclaration>);
      continue;
    }
    if (key in el) {
      try {
        (el as unknown as Record<string, unknown>)[key] = raw;
        continue;
      } catch { /* fall through */ }
    }
    el.setAttribute(key, String(raw));
  }
  for (const child of children.flat(2)) {
    if (child == null || child === false) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function $<T extends HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`missing element: ${sel}`);
  return el;
}

export function maybe$<T extends HTMLElement>(sel: string, root: ParentNode = document): T | null {
  return root.querySelector<T>(sel);
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

// ─── Time ───────────────────────────────────────────────────────────────────

export function relative(ts: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - ts);
  const sec = Math.floor(diff / 1000);
  if (sec < 30) return 'now';
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const d = new Date(ts);
  const sameWeek = (now - ts) < 7 * 24 * 3600 * 1000;
  if (sameWeek) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function dayBucket(ts: number, now: number = Date.now()): string {
  const d = new Date(ts);
  const today = new Date(now);
  const yesterday = new Date(now - 24 * 3600 * 1000);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, today)) return 'Today';
  if (sameDay(d, yesterday)) return 'Yesterday';
  const sameYear = d.getFullYear() === today.getFullYear();
  return d.toLocaleDateString(undefined, sameYear
    ? { weekday: 'long', month: 'short', day: 'numeric' }
    : { year: 'numeric', month: 'short', day: 'numeric' });
}

// ─── Avatar ────────────────────────────────────────────────────────────────

const PALETTE: Array<[string, string]> = [
  ['#3b82f6', '#1d4ed8'],
  ['#8b5cf6', '#6d28d9'],
  ['#06b6d4', '#0e7490'],
  ['#10b981', '#047857'],
  ['#f59e0b', '#b45309'],
  ['#ef4444', '#b91c1c'],
  ['#ec4899', '#be185d'],
  ['#6366f1', '#4338ca'],
];

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function djb2(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function avatarStyle(seed: string): string {
  const [from, to] = PALETTE[djb2(seed) % PALETTE.length];
  return `background: linear-gradient(135deg, ${from}, ${to});`;
}

// ─── Markdown (safe subset, returns DocumentFragment — never raw HTML) ──────
//
// Supported: `code`, **bold**, *italic*, ~strike~, [text](https://url),
// ```fenced```, http(s) auto-links, @mentions. Anything else is text.

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/g;
const MENTION_RE = /@([a-zA-Z0-9_.-]{2,})/g;

function appendText(parent: Node, text: string, mentions?: Set<string>): void {
  if (!text) return;
  const linkified = splitByPattern(text, URL_RE, (match) => {
    const a = document.createElement('a');
    a.href = match;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = match;
    return a;
  });
  for (const part of linkified) {
    if (typeof part !== 'string') { parent.appendChild(part); continue; }
    if (!part) continue;
    const tagged = splitByPattern(part, MENTION_RE, (match, captures) => {
      const handle = captures[0];
      const span = document.createElement('span');
      span.className = mentions?.has(handle.toLowerCase()) ? 'mention mention-self' : 'mention';
      span.textContent = match;
      return span;
    });
    for (const m of tagged) {
      if (typeof m === 'string') parent.appendChild(document.createTextNode(m));
      else parent.appendChild(m);
    }
  }
}

function splitByPattern(
  text: string,
  re: RegExp,
  build: (match: string, captures: string[]) => HTMLElement,
): Array<string | HTMLElement> {
  const out: Array<string | HTMLElement> = [];
  let last = 0;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(build(m[0], m.slice(1)));
    last = re.lastIndex;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function applyInline(text: string, mentions?: Set<string>): DocumentFragment {
  const frag = document.createDocumentFragment();
  const tokens = text.split(/(`[^`\n]+`)/g);
  for (const tok of tokens) {
    if (!tok) continue;
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      const code = document.createElement('code');
      code.textContent = tok.slice(1, -1);
      frag.appendChild(code);
      continue;
    }
    frag.appendChild(renderEmphasis(tok, mentions));
  }
  return frag;
}

function renderEmphasis(text: string, mentions?: Set<string>): DocumentFragment {
  const frag = document.createDocumentFragment();
  const re = /(\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|~([^~\n]+)~|\[([^\]]+)\]\((https?:\/\/[^)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) appendText(frag, text.slice(last, m.index), mentions);
    if (m[2] != null) {
      const b = document.createElement('strong');
      appendText(b, m[2], mentions);
      frag.appendChild(b);
    } else if (m[3] != null) {
      const i = document.createElement('em');
      appendText(i, m[3], mentions);
      frag.appendChild(i);
    } else if (m[4] != null) {
      const s = document.createElement('s');
      appendText(s, m[4], mentions);
      frag.appendChild(s);
    } else if (m[5] != null && m[6] != null) {
      const a = document.createElement('a');
      a.href = m[6];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      appendText(a, m[5], mentions);
      frag.appendChild(a);
    }
    last = re.lastIndex;
  }
  if (last < text.length) appendText(frag, text.slice(last), mentions);
  return frag;
}

export function renderMarkdown(source: string, mentions?: Set<string>): DocumentFragment {
  const root = document.createDocumentFragment();
  const blocks = source.split(/```([\s\S]*?)```/g);
  blocks.forEach((part, idx) => {
    if (idx % 2 === 1) {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = part.replace(/^\n+|\n+$/g, '');
      pre.appendChild(code);
      root.appendChild(pre);
      return;
    }
    const lines = part.split('\n');
    lines.forEach((line, i) => {
      root.appendChild(applyInline(line, mentions));
      if (i < lines.length - 1) root.appendChild(document.createElement('br'));
    });
  });
  return root;
}

export function plainPreview(source: string, max = 80): string {
  const stripped = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/~([^~\n]+)~/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length <= max) return stripped;
  return stripped.slice(0, max - 1).trimEnd() + '…';
}

// ─── Key fingerprint (display only, never log full secret) ──────────────────

export function fingerprint(key: string): string {
  if (!key) return '';
  const t = key.trim();
  if (t.length <= 12) return `${t.slice(0, 4)}…`;
  return `${t.slice(0, 6)}…${t.slice(-4)}`;
}

export function isLikelyValidShape(key: string): boolean {
  const t = key.trim();
  if (t.length < 16) return false;
  return /^[A-Za-z0-9_\-.]+$/.test(t);
}

// ─── Pub/sub store ─────────────────────────────────────────────────────────

export type Listener<T> = (state: T) => void;

export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((prev: T) => Partial<T>)): void;
  subscribe(listener: Listener<T>): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<Listener<T>>();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === 'function' ? patch(state) : patch;
      const merged = { ...state, ...next };
      let changed = false;
      for (const k of Object.keys(merged) as Array<keyof T>) {
        if (merged[k] !== state[k]) { changed = true; break; }
      }
      if (!changed) return;
      state = merged;
      for (const l of listeners) l(state);
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
  };
}

// ─── Slash commands ────────────────────────────────────────────────────────

export interface SlashCommand {
  name: string;
  description: string;
  run(args: string): SlashAction;
}

export type SlashAction =
  | { kind: 'open-url'; url: string }
  | { kind: 'open-options' }
  | { kind: 'clear' }
  | { kind: 'set-room'; query: string }
  | { kind: 'help'; commands: SlashCommand[] }
  | { kind: 'noop' };

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    name: 'docs',
    description: 'Open the API docs (chat, api-keys, rate-limits, authentication)',
    run(args) {
      const slug = args.trim().toLowerCase();
      if (!slug) return { kind: 'open-url', url: docsUrl('chat') };
      const link = DOCS_LINKS.find((l) => l.slug === slug || l.label.toLowerCase() === slug);
      return { kind: 'open-url', url: link ? link.url : docsUrl('chat') };
    },
  },
  {
    name: 'help',
    description: 'List available slash commands',
    run() { return { kind: 'help', commands: SLASH_COMMANDS }; },
  },
  {
    name: 'settings',
    description: 'Open the extension options page',
    run() { return { kind: 'open-options' }; },
  },
  {
    name: 'clear',
    description: 'Clear the message list (local view only)',
    run() { return { kind: 'clear' }; },
  },
  {
    name: 'room',
    description: 'Switch to a room by name',
    run(args) { return { kind: 'set-room', query: args.trim() }; },
  },
];

export function parseSlash(input: string): { command: SlashCommand; args: string } | null {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('/')) return null;
  const space = trimmed.indexOf(' ');
  const name = (space === -1 ? trimmed.slice(1) : trimmed.slice(1, space)).toLowerCase();
  const args = space === -1 ? '' : trimmed.slice(space + 1);
  const command = SLASH_COMMANDS.find((c) => c.name === name);
  return command ? { command, args } : null;
}

export function suggestSlash(input: string): SlashCommand[] {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('/')) return [];
  const partial = trimmed.slice(1).toLowerCase();
  return SLASH_COMMANDS.filter((c) => c.name.startsWith(partial));
}

// ─── Misc ──────────────────────────────────────────────────────────────────

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  return (...args: A) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
