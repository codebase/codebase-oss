import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Every internal link literal must land on a route that exists under app/.
// A deleted page otherwise keeps its inbound links and turns them into 404s
// (the removed /sign-up page was still the target of every failed sign-in).

const WEB_DIR = path.resolve(__dirname, '..');
const APP_DIR = path.join(WEB_DIR, 'app');
const SCAN_ROOTS = ['app', 'components', 'lib'];
// workspace/** is owned by its own surface; tests quote paths on purpose.
const SKIP = /(^|\/)(node_modules|workspace|__tests__)(\/|$)|\.(test|spec)\.tsx?$/;

// Served outside app/ (next.config rewrites, public/ assets).
const EXTERNAL_PREFIXES = ['/preview/', '/vendor/', '/api/'];

type Segment = { kind: 'static'; value: string } | { kind: 'dynamic' } | { kind: 'catchAll'; optional: boolean };

function isRouteFile(name: string): boolean {
  return /^(page|route)\.(tsx?|jsx?|mdx?)$/.test(name);
}

function collectRoutes(dir: string, segments: Segment[], out: Segment[][]): void {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name.startsWith('_') || name === 'node_modules') continue;
      if (/^\(.*\)$/.test(name) || name.startsWith('@')) {
        collectRoutes(full, segments, out);
      } else if (/^\[\[\.\.\..+\]\]$/.test(name)) {
        collectRoutes(full, [...segments, { kind: 'catchAll', optional: true }], out);
      } else if (/^\[\.\.\..+\]$/.test(name)) {
        collectRoutes(full, [...segments, { kind: 'catchAll', optional: false }], out);
      } else if (/^\[.+\]$/.test(name)) {
        collectRoutes(full, [...segments, { kind: 'dynamic' }], out);
      } else {
        collectRoutes(full, [...segments, { kind: 'static', value: name }], out);
      }
    } else if (isRouteFile(name)) {
      out.push(segments);
    }
  }
}

function matches(route: Segment[], parts: string[]): boolean {
  for (let i = 0; i < route.length; i += 1) {
    const segment = route[i]!;
    if (segment.kind === 'catchAll') {
      return segment.optional ? parts.length >= i : parts.length > i;
    }
    const part = parts[i];
    if (part === undefined) return false;
    if (segment.kind === 'static' && segment.value !== part) return false;
  }
  return parts.length === route.length;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(WEB_DIR, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (SKIP.test(rel)) return [];
    if (statSync(path.join(WEB_DIR, rel)).isDirectory()) return sourceFiles(rel);
    return /\.(ts|tsx)$/.test(name) ? [rel] : [];
  });
}

// Each pattern captures the literal path and the character that ends it. A
// `$` means a template interpolation follows, so only the prefix is fixed.
const PATH = String.raw`(\/[A-Za-z0-9_.~/-]*)([?#"'\x60$])`;
const LINK_PATTERNS = [
  new RegExp(String.raw`\bhref=\{?\s*["'\x60]${PATH}`, 'g'),
  new RegExp(String.raw`\b(?:href|path|pathname):\s*["'\x60]${PATH}`, 'g'),
  new RegExp(String.raw`\b(?:router\.(?:push|replace|prefetch)|redirect|permanentRedirect|NextResponse\.redirect)\(\s*["'\x60]${PATH}`, 'g'),
  new RegExp(String.raw`\bwindow\.location(?:\.href)?\s*=\s*["'\x60]${PATH}`, 'g'),
  new RegExp(String.raw`\bwindow\.location\.(?:assign|replace)\(\s*["'\x60]${PATH}`, 'g'),
];

type Link = { file: string; target: string; prefixOnly: boolean };

function internalLinks(): Link[] {
  const links: Link[] = [];
  for (const file of SCAN_ROOTS.flatMap(sourceFiles)) {
    const source = readFileSync(path.join(WEB_DIR, file), 'utf8');
    for (const pattern of LINK_PATTERNS) {
      for (const match of source.matchAll(pattern)) {
        const target = match[1]!;
        if (target.startsWith('//')) continue;
        links.push({ file, target, prefixOnly: match[2] === '$' });
      }
    }
  }
  return links;
}

function matchesPrefix(route: Segment[], parts: string[]): boolean {
  if (parts.length === 0) return true;
  for (let i = 0; i < parts.length; i += 1) {
    const segment = route[i];
    if (!segment) return false;
    if (segment.kind === 'catchAll') return true;
    if (segment.kind === 'static' && segment.value !== parts[i]) return false;
  }
  return true;
}

describe('internal links', () => {
  const routes: Segment[][] = [];
  collectRoutes(APP_DIR, [], routes);

  it('finds the route tree and the links it checks', () => {
    expect(routes.length).toBeGreaterThan(20);
    expect(internalLinks().length).toBeGreaterThan(50);
  });

  it('points every internal href, push and redirect at a real route', () => {
    const dead = internalLinks()
      .filter(({ target, prefixOnly }) => {
        const clean = target.replace(/\/+$/, '') || '/';
        if (EXTERNAL_PREFIXES.some((prefix) => `${clean}/`.startsWith(prefix))) return false;
        if (existsSync(path.join(WEB_DIR, 'public', clean))) return false;
        // `/foo/${id}` fixes `foo` and leaves the rest to runtime; `/foo${x}`
        // fixes nothing beyond the partial segment, so drop that one.
        const parts = clean.split('/').filter(Boolean);
        if (prefixOnly && !target.endsWith('/')) parts.pop();
        return prefixOnly
          ? !routes.some((route) => matchesPrefix(route, parts))
          : !routes.some((route) => matches(route, parts));
      })
      .map(({ file, target }) => `${file} -> ${target}`);
    expect(dead).toEqual([]);
  });
});
