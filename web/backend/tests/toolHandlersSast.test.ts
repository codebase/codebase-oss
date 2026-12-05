/**
 * toolHandlers — Q-22 SAST hook contract tests.
 *
 * Verifies that write_file and edit_file run the SAST scanner on written
 * content and append findings to the tool result string. This is the
 * regression net for the real-time scanning integration — a refactor that
 * drops the import or skips the scan breaks these immediately.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';

let tempDir: string;

beforeEach(async () => {
  tempDir = path.join(
    os.tmpdir(),
    `codebase-sast-hook-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  await fs.mkdir(tempDir, { recursive: true });
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe('write_file — SAST hook', () => {
  it('appends SECURITY findings when file contains eval()', async () => {
    const { createToolHandlers } = await import('../agent/toolHandlers.js');
    const handlers = createToolHandlers(tempDir, { sessionId: 'test', projectId: 'p1' });
    const result = await handlers.write_file({
      path: 'src/danger.js',
      content: 'const x = eval("1+1");\n',
    });
    expect(result).toContain('SECURITY:');
    expect(result).toContain('eval');
    expect(result).toContain('CRITICAL');
  });

  it('appends SECURITY findings when file contains hardcoded AWS key', async () => {
    const { createToolHandlers } = await import('../agent/toolHandlers.js');
    const handlers = createToolHandlers(tempDir, { sessionId: 'test', projectId: 'p1' });
    const result = await handlers.write_file({
      path: 'src/config.js',
      content: 'export const key = "AKIAABCDEFGHIJKLMNOP";\n',
    });
    expect(result).toContain('SECURITY:');
    expect(result).toContain('CRITICAL');
  });

  it('does not append SECURITY block for clean code', async () => {
    const { createToolHandlers } = await import('../agent/toolHandlers.js');
    const handlers = createToolHandlers(tempDir, { sessionId: 'test', projectId: 'p1' });
    const result = await handlers.write_file({
      path: 'src/clean.js',
      content: 'export const add = (a, b) => a + b;\n',
    });
    expect(result).not.toContain('SECURITY:');
    expect(result).toContain('Created src/clean.js');
  });

  it('scans non-code extensions silently (no findings for .png)', async () => {
    const { createToolHandlers } = await import('../agent/toolHandlers.js');
    const handlers = createToolHandlers(tempDir, { sessionId: 'test', projectId: 'p1' });
    const result = await handlers.write_file({
      path: 'assets/logo.png',
      content: 'eval("hack")',  // Even if content looks dangerous, .png is skipped
    });
    expect(result).not.toContain('SECURITY:');
  });
});

describe('edit_file — SAST hook', () => {
  it('appends SECURITY findings when edit introduces eval()', async () => {
    // Seed a clean file first
    const srcPath = path.join(tempDir, 'src');
    await fs.mkdir(srcPath, { recursive: true });
    await fs.writeFile(path.join(srcPath, 'app.js'), 'const x = 1;\n', 'utf-8');

    const { createToolHandlers } = await import('../agent/toolHandlers.js');
    const handlers = createToolHandlers(tempDir, { sessionId: 'test', projectId: 'p1' });
    await handlers.read_file({ path: 'src/app.js' });
    const result = await handlers.edit_file({
      path: 'src/app.js',
      old_text: 'const x = 1;',
      new_text: 'const x = eval("1");',
    });
    expect(result).toContain('SECURITY:');
    expect(result).toContain('eval');
  });

  it('does not append SECURITY block when edit result is clean', async () => {
    const srcPath = path.join(tempDir, 'src');
    await fs.mkdir(srcPath, { recursive: true });
    await fs.writeFile(path.join(srcPath, 'app.js'), 'const x = 1;\n', 'utf-8');

    const { createToolHandlers } = await import('../agent/toolHandlers.js');
    const handlers = createToolHandlers(tempDir, { sessionId: 'test', projectId: 'p1' });
    await handlers.read_file({ path: 'src/app.js' });
    const result = await handlers.edit_file({
      path: 'src/app.js',
      old_text: 'const x = 1;',
      new_text: 'const x = 2;',
    });
    expect(result).not.toContain('SECURITY:');
    expect(result).toContain('Edited src/app.js');
  });
});

describe('SAST scan performance', () => {
  it('single-file scan completes in <50ms', async () => {
    // @ts-expect-error — plain JS module, no type declarations
    const { scan } = await import('../services/sastScanner.js');
    const bigContent = 'const x = 1;\n'.repeat(1000) + 'eval("x");\n';
    const start = performance.now();
    scan([{ path: 'big.js', content: bigContent }]);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(50);
  });
});
