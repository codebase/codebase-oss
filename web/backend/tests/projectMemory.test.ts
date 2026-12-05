/**
 * Project Memory Management — Tests
 *
 * Covers the four steps of the memory management system:
 * 1. buildProjectStateSection — metadata → AGENTS.md injection
 * 2. generateArchitectureGraph — import analysis → mermaid graph
 * 3. extractDecisions — compaction summary → structured decisions
 * 4. buildRulesContent — QA answers → RULES.md (tested via writeAgentsMd indirectly)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { tmpdir } from 'os';
import { join } from 'path';
import { promises as fs } from 'fs';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

// ═══════════════════════════════════════════════════════════════════════
// Step 1: buildProjectStateSection
// ═══════════════════════════════════════════════════════════════════════

import { buildProjectStateSection } from '../ws/formatters.js';

describe('buildProjectStateSection', () => {
  it('returns empty string when metadata is null', () => {
    expect(buildProjectStateSection(null, {})).toBe('');
  });

  it('returns empty string when metadata has no relevant data', () => {
    expect(buildProjectStateSection({}, {})).toBe('');
  });

  it('builds file manifest from build ledger', () => {
    const metadata = {
      buildLedger: [
        { filesChanged: ['index.html', 'styles.css'], isFollowUp: false, model: 'gpt-4o' },
        { filesChanged: ['app.js', 'styles.css'], isFollowUp: true, model: 'gpt-4o' },
      ],
    };
    const result = buildProjectStateSection(metadata, {});
    expect(result).toContain('### Files (3)');
    expect(result).toContain('`index.html`');
    expect(result).toContain('`styles.css`');
    expect(result).toContain('`app.js`');
    expect(result).toContain('created turn 1, modified turn 2');
  });

  it('builds build timeline from ledger', () => {
    const metadata = {
      buildLedger: [
        { filesChanged: ['a.js', 'b.js'], isFollowUp: false, model: 'gpt-4o' },
        { filesChanged: ['a.js'], isFollowUp: true, model: 'claude-3' },
      ],
    };
    const result = buildProjectStateSection(metadata, {});
    expect(result).toContain('### Build Timeline');
    expect(result).toContain('Turn 1: initial build (gpt-4o) — 2 files');
    expect(result).toContain('Turn 2: follow-up (claude-3) — 1 file');
  });

  it('includes decisions when present', () => {
    const metadata = {
      buildLedger: [{ filesChanged: ['a.js'], isFollowUp: false, model: 'x' }],
      decisions: [
        { choice: 'Tailwind over Bootstrap', reason: 'user preference', affects: ['styles.css'] },
      ],
    };
    const result = buildProjectStateSection(metadata, {});
    expect(result).toContain('### Decisions');
    expect(result).toContain('**Tailwind over Bootstrap**');
    expect(result).toContain('user preference');
    expect(result).toContain('affects: styles.css');
  });

  it('includes mermaid graph when present', () => {
    const metadata = {
      buildLedger: [{ filesChanged: ['a.js'], isFollowUp: false, model: 'x' }],
      architectureGraph: 'graph TD\n    App --> Header',
    };
    const result = buildProjectStateSection(metadata, {});
    expect(result).toContain('### Architecture Contract');
    expect(result).toContain('```mermaid');
    expect(result).toContain('App --> Header');
  });

  it('caps file manifest at 40 entries', () => {
    const files = Array.from({ length: 50 }, (_, i) => `file${i}.js`);
    const metadata = {
      buildLedger: [{ filesChanged: files, isFollowUp: false, model: 'x' }],
    };
    const result = buildProjectStateSection(metadata, {});
    expect(result).toContain('### Files (50)');
    expect(result).toContain('and 10 more files');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Step 2: generateArchitectureGraph
// ═══════════════════════════════════════════════════════════════════════

// Stub metadata for architectureGraph tests
vi.mock('../lib/metadata.js', () => ({
  readMetadata: vi.fn().mockResolvedValue({}),
  writeMetadata: vi.fn().mockResolvedValue(undefined),
  METADATA_FILE: '.codebase-metadata.json',
}));

import { generateArchitectureGraph } from '../ws/architectureGraph.js';

describe('generateArchitectureGraph', () => {
  let testDir: string;

  beforeEach(async () => {
    testDir = join(tmpdir(), `arch-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(testDir, { recursive: true });
  });

  afterEach(async () => {
    try { await fs.rm(testDir, { recursive: true, force: true }); } catch {}
  });

  it('returns empty string for projects with fewer than 3 source files', async () => {
    await fs.writeFile(join(testDir, 'index.js'), 'console.log("hi")', 'utf-8');
    await fs.writeFile(join(testDir, 'style.css'), 'body {}', 'utf-8');
    const result = await generateArchitectureGraph(testDir);
    expect(result).toBe('');
  });

  it('generates a mermaid graph from import relationships', async () => {
    await fs.writeFile(join(testDir, 'App.jsx'), `
import Header from './Header';
import Footer from './Footer';
export default function App() { return <div><Header/><Footer/></div>; }
`, 'utf-8');
    await fs.writeFile(join(testDir, 'Header.jsx'), `
export default function Header() { return <header>Hi</header>; }
`, 'utf-8');
    await fs.writeFile(join(testDir, 'Footer.jsx'), `
export default function Footer() { return <footer>Bye</footer>; }
`, 'utf-8');

    const result = await generateArchitectureGraph(testDir);
    expect(result).toContain('graph TD');
    expect(result).toContain('App --> Header');
    expect(result).toContain('App --> Footer');
  });

  it('handles nested directories', async () => {
    await fs.mkdir(join(testDir, 'components'), { recursive: true });
    await fs.writeFile(join(testDir, 'App.tsx'), `
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
`, 'utf-8');
    await fs.writeFile(join(testDir, 'components', 'Header.tsx'), `
export function Header() { return <header/>; }
`, 'utf-8');
    await fs.writeFile(join(testDir, 'components', 'Sidebar.tsx'), `
export function Sidebar() { return <nav/>; }
`, 'utf-8');

    const result = await generateArchitectureGraph(testDir);
    expect(result).toContain('graph TD');
    expect(result).toContain('App --> Header');
    expect(result).toContain('App --> Sidebar');
  });

  it('skips node_modules and dist directories', async () => {
    await fs.mkdir(join(testDir, 'node_modules', 'react'), { recursive: true });
    await fs.writeFile(join(testDir, 'node_modules', 'react', 'index.js'), 'module.exports = {}', 'utf-8');
    await fs.writeFile(join(testDir, 'App.jsx'), 'import React from "react"; export default () => <div/>;', 'utf-8');
    await fs.writeFile(join(testDir, 'utils.js'), 'export const x = 1;', 'utf-8');
    await fs.writeFile(join(testDir, 'main.js'), 'import "./utils"; import "./App";', 'utf-8');

    const result = await generateArchitectureGraph(testDir);
    // Should not include node_modules files
    expect(result).not.toContain('react');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Step 3: extractDecisions
// ═══════════════════════════════════════════════════════════════════════

import { extractDecisions } from '../agent/conversationManager.js';

describe('extractDecisions', () => {
  it('returns empty array for null/empty input', () => {
    expect(extractDecisions(null)).toEqual([]);
    expect(extractDecisions('')).toEqual([]);
  });

  it('extracts decisions from YAML block', () => {
    const summary = `## Progress
Built the header.

## Decisions
\`\`\`yaml
decisions:
  - choice: "Tailwind over styled-components"
    reason: "user preference — faster iteration"
    affects:
      - Header.tsx
      - App.tsx
  - choice: "dark theme only"
    reason: "user explicitly requested no toggle"
\`\`\`
`;

    const result = extractDecisions(summary);
    expect(result).toHaveLength(2);
    expect(result[0].choice).toBe('Tailwind over styled-components');
    expect(result[0].reason).toContain('user preference');
    expect(result[0].affects).toContain('Header.tsx');
    expect(result[1].choice).toBe('dark theme only');
  });

  it('falls back to bullet extraction when no YAML block', () => {
    const summary = `## Progress
Something.

## Decisions
- **Chose React over Vue** — user is familiar with React
- **No modals** — user prefers slide-over panels
`;

    const result = extractDecisions(summary);
    expect(result).toHaveLength(2);
    expect(result[0].choice).toBe('Chose React over Vue');
    expect(result[0].reason).toContain('familiar with React');
    expect(result[1].choice).toBe('No modals');
  });

  it('returns empty when no decisions section exists', () => {
    const summary = `## Progress
Built the thing.

## Next Steps
Do more stuff.`;

    const result = extractDecisions(summary);
    expect(result).toEqual([]);
  });

  it('handles unquoted YAML values', () => {
    const summary = `\`\`\`yaml
decisions:
  - choice: dark mode only
    reason: user said no light mode
\`\`\``;
    const result = extractDecisions(summary);
    expect(result).toHaveLength(1);
    expect(result[0].choice).toBe('dark mode only');
    expect(result[0].reason).toBe('user said no light mode');
  });

  it('handles extra whitespace in fence markers', () => {
    const summary = `\`\`\`  yaml
decisions:
  - choice: "use Tailwind"
    reason: "fastest option"
\`\`\``;
    const result = extractDecisions(summary);
    expect(result).toHaveLength(1);
    expect(result[0].choice).toBe('use Tailwind');
  });

  it('handles bullet fallback with en-dash separator', () => {
    const summary = `## Decisions
- **React Router v6** – standard for SPA routing
- No server-side rendering – user wants static deploy
`;
    const result = extractDecisions(summary);
    expect(result).toHaveLength(2);
    expect(result[0].choice).toBe('React Router v6');
    expect(result[1].choice).toContain('No server-side rendering');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Architecture Validation
// ═══════════════════════════════════════════════════════════════════════

import { validateArchitecture } from '../ws/architectureGraph.js';

describe('validateArchitecture', () => {
  it('returns empty array for identical graphs', () => {
    const graph = 'graph TD\n    App --> Header\n    App --> Footer';
    expect(validateArchitecture(graph, graph)).toEqual([]);
  });

  it('detects added edges', () => {
    const prev = 'graph TD\n    App --> Header';
    const curr = 'graph TD\n    App --> Header\n    App --> Sidebar';
    const result = validateArchitecture(prev, curr);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ type: 'added', edge: 'App --> Sidebar' });
  });

  it('detects removed edges', () => {
    const prev = 'graph TD\n    App --> Header\n    App --> Footer';
    const curr = 'graph TD\n    App --> Header';
    const result = validateArchitecture(prev, curr);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ type: 'removed', edge: 'App --> Footer' });
  });

  it('handles empty previous graph (first build)', () => {
    const curr = 'graph TD\n    App --> Header\n    App --> Footer';
    const result = validateArchitecture('', curr);
    expect(result).toHaveLength(2);
    expect(result.every(d => d.type === 'added')).toBe(true);
  });

  it('handles both added and removed', () => {
    const prev = 'graph TD\n    App --> Header\n    App --> OldNav';
    const curr = 'graph TD\n    App --> Header\n    App --> NewNav';
    const result = validateArchitecture(prev, curr);
    expect(result).toHaveLength(2);
    expect(result.find(d => d.type === 'added')!.edge).toBe('App --> NewNav');
    expect(result.find(d => d.type === 'removed')!.edge).toBe('App --> OldNav');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// buildProjectStateSection — divergences
// ═══════════════════════════════════════════════════════════════════════

describe('buildProjectStateSection — divergences', () => {
  it('surfaces architecture divergences when present', () => {
    const metadata = {
      buildLedger: [{ filesChanged: ['a.js'], isFollowUp: false, model: 'x' }],
      architectureGraph: 'graph TD\n    App --> Header',
      architectureDivergences: [
        { type: 'added', edge: 'App --> NewComponent' },
        { type: 'removed', edge: 'App --> OldComponent' },
      ],
    };
    const result = buildProjectStateSection(metadata, {});
    expect(result).toContain('divergences detected');
    expect(result).toContain('New dependency: App --> NewComponent');
    expect(result).toContain('Removed dependency: App --> OldComponent');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Architecture graph — CSS imports + collision handling
// ═══════════════════════════════════════════════════════════════════════

describe('generateArchitectureGraph — extended', () => {
  let testDir: string;

  beforeEach(async () => {
    testDir = join(tmpdir(), `arch-ext-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(testDir, { recursive: true });
  });

  afterEach(async () => {
    try { await fs.rm(testDir, { recursive: true, force: true }); } catch {}
  });

  it('captures CSS @import relationships', async () => {
    await fs.writeFile(join(testDir, 'main.css'), `@import './reset.css';\n@import url('./theme.css');`, 'utf-8');
    await fs.writeFile(join(testDir, 'reset.css'), 'body { margin: 0; }', 'utf-8');
    await fs.writeFile(join(testDir, 'theme.css'), ':root { --c: blue; }', 'utf-8');
    await fs.writeFile(join(testDir, 'App.js'), `import './main.css'; export default () => {};`, 'utf-8');

    const result = await generateArchitectureGraph(testDir);
    expect(result).toContain('main --> reset');
    expect(result).toContain('main --> theme');
  });

  it('captures re-exports from barrel files', async () => {
    await fs.mkdir(join(testDir, 'components'), { recursive: true });
    await fs.writeFile(join(testDir, 'components', 'index.ts'), `export { Header } from './Header';\nexport { Footer } from './Footer';`, 'utf-8');
    await fs.writeFile(join(testDir, 'components', 'Header.ts'), `export function Header() {}`, 'utf-8');
    await fs.writeFile(join(testDir, 'components', 'Footer.ts'), `export function Footer() {}`, 'utf-8');
    await fs.writeFile(join(testDir, 'App.ts'), `import { Header } from './components';`, 'utf-8');

    const result = await generateArchitectureGraph(testDir);
    expect(result).toContain('graph TD');
    // App imports components/index.ts (barrel), barrel re-exports Header + Footer
    expect(result).toContain('components --> Header');
    expect(result).toContain('components --> Footer');
  });

  it('handles node ID collisions with parent prefix', async () => {
    await fs.mkdir(join(testDir, 'admin'), { recursive: true });
    await fs.mkdir(join(testDir, 'user'), { recursive: true });
    await fs.writeFile(join(testDir, 'admin', 'Dashboard.tsx'), `export function Dashboard() {}`, 'utf-8');
    await fs.writeFile(join(testDir, 'user', 'Dashboard.tsx'), `export function Dashboard() {}`, 'utf-8');
    await fs.writeFile(join(testDir, 'App.tsx'), `import './admin/Dashboard';\nimport './user/Dashboard';`, 'utf-8');

    const result = await generateArchitectureGraph(testDir);
    expect(result).toContain('graph TD');
    // Should have disambiguated IDs
    expect(result).toContain('admin__Dashboard');
    expect(result).toContain('user__Dashboard');
  });
});

// audit B3 regressions
import { buildMemoryContext as _bmc } from '../agent/memoryManager.js';
import { mkdtemp as _mkdtemp, mkdir as _mkdir, writeFile as _writeFile, rm as _rm } from 'fs/promises';
import { tmpdir as _tmpdir } from 'os';
import { join as _join } from 'path';

describe('memory resilience (audit B3)', () => {
  it('skips an oversized memory instead of dropping everything behind it', async () => {
    const dir = await _mkdtemp(_join(_tmpdir(), 'mem-b3-'));
    const memDir = _join(dir, '.codebase', 'memory');
    await _mkdir(memDir, { recursive: true });
    // Newest-first ordering: the huge entry sorts first and used to `break`
    // the loop, silently disabling ALL project memory.
    await _writeFile(_join(memDir, 'small.md'), '---\ntype: gotcha\ndescription: keep me\n---\nUse pnpm never npm here.\n');
    await new Promise((r) => setTimeout(r, 10));
    await _writeFile(_join(memDir, 'huge.md'), `---\ntype: gotcha\ndescription: too big\n---\n${'x'.repeat(9000)}\n`);
    const context = await _bmc(dir);
    expect(context).not.toBeNull();
    expect(context).toContain('keep me');
    expect(context).not.toContain('xxxxxxxxxx');
    await _rm(dir, { recursive: true, force: true });
  });
});
