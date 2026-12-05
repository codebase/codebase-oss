/**
 * Project Service — Unit Tests
 *
 * Tests project management: path conversion, project creation, file reading,
 * project type detection, and critical PATH TRAVERSAL prevention.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { writeMetadata } from '../lib/metadata.js';

vi.mock('../lib/metadata.js', () => ({
  readMetadata: vi.fn().mockResolvedValue(null),
  writeMetadata: vi.fn().mockResolvedValue(undefined),
}));

// ─── Import SUT (no heavy mocking needed — uses real fs with temp dir) ───

// @ts-ignore — JS module without type declarations
import { ProjectService } from '../services/projectService.js';

// ─── Test Setup ──────────────────────────────────────────────────────

let service: any;
let tempDir: string;

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

async function pathExists(p: string) {
  try { await fs.access(p); return true; } catch { return false; }
}

beforeEach(async () => {
  tempDir = path.join(os.tmpdir(), `codebase-test-${Date.now()}`);
  await ensureDir(tempDir);
  vi.mocked(writeMetadata).mockClear();

  service = new ProjectService();
  // Override baseOutputDir to use temp directory
  service.baseOutputDir = tempDir;
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────────────────────
// toAbsolutePath / toRelativePath
// ─────────────────────────────────────────────────────────────────────

describe('toAbsolutePath', () => {
  it('should convert relative path to absolute', () => {
    const result = service.toAbsolutePath('anonymous/my-project');
    expect(result).toBe(path.join(tempDir, 'anonymous/my-project'));
  });

  it('should return already-absolute path unchanged', () => {
    const absPath = '/some/absolute/path';
    const result = service.toAbsolutePath(absPath);
    expect(result).toBe(absPath);
  });

  it('should return empty string for empty input', () => {
    expect(service.toAbsolutePath('')).toBe('');
  });

  it('should return empty string for null/undefined input', () => {
    expect(service.toAbsolutePath(null as any)).toBe('');
    expect(service.toAbsolutePath(undefined as any)).toBe('');
  });
});

describe('toRelativePath', () => {
  it('should convert absolute path to relative', () => {
    const absPath = path.join(tempDir, 'anonymous/my-project');
    const result = service.toRelativePath(absPath);
    expect(result).toBe('anonymous/my-project');
  });

  it('should return already-relative path unchanged', () => {
    const result = service.toRelativePath('anonymous/my-project');
    expect(result).toBe('anonymous/my-project');
  });

  it('should return empty string for empty input', () => {
    expect(service.toRelativePath('')).toBe('');
  });
});

// ─────────────────────────────────────────────────────────────────────
// generateProjectName
// ─────────────────────────────────────────────────────────────────────

describe('generateProjectName', () => {
  it('should extract kebab-case name from prompt', () => {
    const result = service.generateProjectName('Build a Todo App with React');
    expect(result).toBe('todo-with-react');
  });

  it('should cap at 4 words', () => {
    const result = service.generateProjectName('a very long prompt with many words indeed');
    const words = result.split('-');
    expect(words.length).toBeLessThanOrEqual(4);
  });

  it('should strip special characters', () => {
    const result = service.generateProjectName('Build a portfolio! @with #cool effects');
    expect(result).not.toMatch(/[!@#]/);
  });

  it('should filter short words (≤2 chars)', () => {
    const result = service.generateProjectName('I am a developer in AI');
    // 'I', 'am', 'a', 'in', 'AI' are all ≤2 chars, only 'developer' survives
    expect(result).toContain('developer');
  });

  it('should return "project" for empty prompt', () => {
    expect(service.generateProjectName('')).toBe('project');
  });

  it('uses an explicitly named product instead of leading stack adjectives', () => {
    expect(service.generateProjectName(
      'Build a polished Svelte 5 and TypeScript neighborhood seed library called Seed Commons. Seed exactly 8 varieties.',
    )).toBe('seed-commons');
  });

  it('stops an explicitly named product before following implementation detail', () => {
    expect(service.generateProjectName(
      'Create an app named The Mending Room with a dashboard and ticket workflow.',
    )).toBe('the-mending-room');
  });
});

// ─────────────────────────────────────────────────────────────────────
// detectProjectType
// ─────────────────────────────────────────────────────────────────────

describe('detectProjectType', () => {
  it('should detect next.js', () => {
    expect(service.detectProjectType('Build a Next.js app')).toBe('nextjs');
    expect(service.detectProjectType('build nextjs dashboard')).toBe('nextjs');
  });

  it('should detect fullstack', () => {
    expect(service.detectProjectType('full-stack app')).toBe('fullstack');
    expect(service.detectProjectType('full stack saas')).toBe('fullstack');
    expect(service.detectProjectType('react with api backend')).toBe('fullstack');
  });

  it('should detect node-backend', () => {
    expect(service.detectProjectType('express api server')).toBe('node-backend');
    expect(service.detectProjectType('rest api endpoint')).toBe('node-backend');
  });

  it('should detect built-frontend for frameworks', () => {
    expect(service.detectProjectType('react app')).toBe('built-frontend');
    expect(service.detectProjectType('vue dashboard')).toBe('built-frontend');
    expect(service.detectProjectType('svelte application')).toBe('built-frontend');
  });

  it('should detect static for simple projects', () => {
    expect(service.detectProjectType('simple landing page')).toBe('static');
    expect(service.detectProjectType('basic html portfolio')).toBe('static');
    expect(service.detectProjectType('countdown timer static site')).toBe('static');
  });

  it('should default to built-frontend for complex prompts', () => {
    expect(service.detectProjectType('e-commerce store with checkout')).toBe('built-frontend');
    expect(service.detectProjectType('admin panel dashboard')).toBe('built-frontend');
  });

  it('should be case insensitive', () => {
    expect(service.detectProjectType('REACT APP')).toBe('built-frontend');
    expect(service.detectProjectType('NEXT.JS Dashboard')).toBe('nextjs');
  });
});

// ─────────────────────────────────────────────────────────────────────
// createProject
// ─────────────────────────────────────────────────────────────────────

describe('createProject', () => {
  it('should create project directory with short ID', async () => {
    const project = await service.createProject('Build a Todo App', 'sess-1', 'user-1');

    expect(project.id).toHaveLength(8);
    expect(project.name).toBe('todo');
    expect(project.userId).toBe('user-1');
    expect(project.sessionId).toBe('sess-1');
    expect(project.status).toBe('in_progress');
    expect(project.visibility).toBe('private');
    expect(await pathExists(project.path)).toBe(true);
  });

  it('should create user directory if it does not exist', async () => {
    const project = await service.createProject('Test', 'sess-1', 'new-user');

    const userDir = path.join(tempDir, 'new-user');
    expect(await pathExists(userDir)).toBe(true);
  });

  it('should generate unique IDs for each project', async () => {
    const project1 = await service.createProject('App 1', 'sess-1', 'user-1');
    const project2 = await service.createProject('App 2', 'sess-2', 'user-1');

    expect(project1.id).not.toBe(project2.id);
    expect(project1.uuid).not.toBe(project2.uuid);
  });

  it('should cache project in metadata map', async () => {
    const project = await service.createProject('Test', 'sess-1', 'user-1');

    const cached = service.getProjectById(project.id);
    expect(cached).not.toBeNull();
    expect(cached!.id).toBe(project.id);
  });

  it('persists the selected scaffold and derives its project type at creation', async () => {
    const project = await service.createProject(
      'Build a game',
      'sess-scaffold',
      'user-1',
      { scaffoldId: 'scaffold-2d-platformer' },
    );

    expect(project.scaffoldId).toBe('scaffold-2d-platformer');
    expect(project.metadata).toMatchObject({
      scaffoldId: 'scaffold-2d-platformer',
      type: 'built-frontend',
    });

    expect(writeMetadata).toHaveBeenCalledWith(project.path, expect.objectContaining({
      scaffoldId: 'scaffold-2d-platformer',
      metadata: expect.objectContaining({
        scaffoldId: 'scaffold-2d-platformer',
        type: 'built-frontend',
      }),
    }));
  });
});

// ─────────────────────────────────────────────────────────────────────
// PATH TRAVERSAL TESTS (Security Critical)
// ─────────────────────────────────────────────────────────────────────

describe('readProjectFile — path traversal prevention', () => {
  let projectId: string;
  let projectPath: string;

  beforeEach(async () => {
    const project = await service.createProject('Secure Test', 'sess-1', 'user-1');
    projectId = project.id;
    projectPath = project.path;

    // Create a legitimate file inside the project
    await fs.writeFile(path.join(projectPath, 'index.html'), '<h1>Hello</h1>');
  });

  it('should read legitimate files within the project', async () => {
    const content = await service.readProjectFile(projectId, 'index.html');
    expect(content).toBe('<h1>Hello</h1>');
  });

  it('reads files when callers use the shareable project UUID', async () => {
    const project = service.getProjectById(projectId);
    const content = await service.readProjectFile(project.uuid, 'index.html');

    expect(content).toBe('<h1>Hello</h1>');
  });

  it('rejects a traversal that would escape the project root', async () => {
    // Containment guard should fire before any fs.pathExists lookup.
    // Code PATH_OUTSIDE_PROJECT is the contract the route handler matches
    // to translate into 400 (generic message, no path disclosure).
    await expect(
      service.readProjectFile(projectId, '../../../etc/passwd'),
    ).rejects.toMatchObject({ code: 'PATH_OUTSIDE_PROJECT' });
  });

  it('rejects nested traversal even when the prefix looks legit', async () => {
    await expect(
      service.readProjectFile(projectId, 'src/../../../../../../tmp/evil'),
    ).rejects.toMatchObject({ code: 'PATH_OUTSIDE_PROJECT' });
  });

  it('rejects an absolute path that points outside the project root', async () => {
    await expect(
      service.readProjectFile(projectId, '/etc/passwd'),
    ).rejects.toMatchObject({ code: 'PATH_OUTSIDE_PROJECT' });
  });

  it('allows a nested legitimate path under the project root', async () => {
    // Make sure the guard doesn't false-positive on normal subdirectory reads.
    await ensureDir(path.join(projectPath, 'src', 'pages'));
    await fs.writeFile(path.join(projectPath, 'src', 'pages', 'Home.tsx'), 'ok');
    const content = await service.readProjectFile(projectId, 'src/pages/Home.tsx');
    expect(content).toBe('ok');
  });
});

// ─────────────────────────────────────────────────────────────────────
// shouldSkipDirectory
// ─────────────────────────────────────────────────────────────────────

describe('shouldSkipDirectory', () => {
  it('should skip node_modules', () => {
    expect(service.shouldSkipDirectory('node_modules')).toBe(true);
  });

  it('should skip .git', () => {
    expect(service.shouldSkipDirectory('.git')).toBe(true);
  });

  it('should skip .next', () => {
    expect(service.shouldSkipDirectory('.next')).toBe(true);
  });

  it('should skip .vite', () => {
    expect(service.shouldSkipDirectory('.vite')).toBe(true);
  });

  it('should skip hidden directories (dot-prefixed)', () => {
    expect(service.shouldSkipDirectory('.hidden')).toBe(true);
  });

  it('should not skip normal directories', () => {
    expect(service.shouldSkipDirectory('src')).toBe(false);
    expect(service.shouldSkipDirectory('components')).toBe(false);
    expect(service.shouldSkipDirectory('public')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────
// generateSimilarFilenames
// ─────────────────────────────────────────────────────────────────────

describe('generateSimilarFilenames', () => {
  it('should generate CSS alternatives', () => {
    const result = service.generateSimilarFilenames('style.css');
    expect(result).toContain('styles.css');
    expect(result).toContain('main.css');
    expect(result).toContain('app.css');
    expect(result).toContain('index.css');
  });

  it('should generate JS alternatives', () => {
    const result = service.generateSimilarFilenames('main.js');
    expect(result).toContain('index.js');
    expect(result).toContain('app.js');
    expect(result).toContain('script.js');
  });

  it('should include JSX variants for JS files', () => {
    const result = service.generateSimilarFilenames('main.js');
    expect(result.some((f: string) => f.endsWith('.jsx'))).toBe(true);
  });

  it('should return unique results (no duplicates)', () => {
    const result = service.generateSimilarFilenames('style.css');
    const unique = [...new Set(result)];
    expect(result.length).toBe(unique.length);
  });

  it('should return empty array for unknown file type', () => {
    const result = service.generateSimilarFilenames('readme.md');
    expect(result).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────
// generateFallbackPaths
// ─────────────────────────────────────────────────────────────────────

describe('generateFallbackPaths', () => {
  it('should generate CSS fallback paths', () => {
    const result = service.generateFallbackPaths('style.css');
    expect(result.length).toBeGreaterThan(0);
    expect(result.some((p: string) => p.includes('src/'))).toBe(true);
    expect(result.some((p: string) => p.includes('public/'))).toBe(true);
  });

  it('should generate JS fallback paths', () => {
    const result = service.generateFallbackPaths('main.js');
    expect(result.length).toBeGreaterThan(0);
    expect(result.some((p: string) => p.endsWith('.jsx'))).toBe(true);
  });

  it('should exclude the original path from fallbacks', () => {
    const result = service.generateFallbackPaths('style.css');
    expect(result).not.toContain('style.css');
  });

  it('should try root path for files with directory prefix', () => {
    const result = service.generateFallbackPaths('src/style.css');
    expect(result).toContain('style.css');
  });
});

// ─────────────────────────────────────────────────────────────────────
// getProjectFiles
// ─────────────────────────────────────────────────────────────────────

describe('getProjectFiles', () => {
  it('should scan disk and return file list', async () => {
    const project = await service.createProject('File Test', 'sess-1', 'user-1');

    // Create some files
    await fs.writeFile(path.join(project.path, 'index.html'), '<html>');
    await fs.writeFile(path.join(project.path, 'style.css'), 'body {}');
    await ensureDir(path.join(project.path, 'src'));
    await fs.writeFile(path.join(project.path, 'src', 'app.js'), 'console.log(1)');

    const files = await service.getProjectFiles(project.id);

    expect(files.length).toBe(3);
    expect(files.some((f: any) => f.name === 'index.html')).toBe(true);
    expect(files.some((f: any) => f.path === 'src/app.js')).toBe(true);
  });

  it('should skip hidden files and node_modules', async () => {
    const project = await service.createProject('Skip Test', 'sess-1', 'user-1');

    await fs.writeFile(path.join(project.path, '.gitignore'), '*');
    await ensureDir(path.join(project.path, 'node_modules'));
    await fs.writeFile(path.join(project.path, 'node_modules', 'pkg.json'), '{}');
    await fs.writeFile(path.join(project.path, 'index.html'), '<html>');

    const files = await service.getProjectFiles(project.id);

    expect(files.length).toBe(1);
    expect(files[0].name).toBe('index.html');
  });

  it('should skip AGENTS.md file', async () => {
    const project = await service.createProject('Agents Test', 'sess-1', 'user-1');

    await fs.writeFile(path.join(project.path, 'AGENTS.md'), '# Agent config');
    await fs.writeFile(path.join(project.path, 'index.html'), '<html>');

    const files = await service.getProjectFiles(project.id);

    expect(files.length).toBe(1);
    expect(files.every((f: any) => f.name !== 'AGENTS.md')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────
// completeProject
// ─────────────────────────────────────────────────────────────────────

describe('completeProject', () => {
  it('should mark project as completed', async () => {
    const project = await service.createProject('Complete Test', 'sess-1', 'user-1');

    const result = await service.completeProject(project.id);

    expect(result?.status).toBe('completed');
    expect(result?.metadata.status).toBe('completed');
    expect(result?.completedAt).toBeDefined();

    expect(writeMetadata).toHaveBeenLastCalledWith(
      project.path,
      expect.objectContaining({
        status: 'completed',
        metadata: expect.objectContaining({ status: 'completed' }),
      }),
    );
  });

  it('should return undefined for non-existent project', async () => {
    const result = await service.completeProject('nonexistent');
    expect(result).toBeUndefined();
  });
});

describe('createProject containment', () => {
  it.each(['..', '../escape', 'anon_../../escape', '/abs', 'a/b'])('refuses userId %s', async (userId) => {
    await expect(service.createProject('a todo app', 'sess-1', userId)).rejects.toThrow(/invalid project owner/);
    expect(await pathExists(path.join(path.dirname(tempDir), 'escape'))).toBe(false);
  });

  it('still creates a project for an email identity', async () => {
    const project = await service.createProject('a todo app', 'sess-2', 'user@example.com');
    expect(project.path.startsWith(path.join(tempDir, 'user@example.com') + path.sep)).toBe(true);
  });
});
