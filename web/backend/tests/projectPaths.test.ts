import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  migrateLegacyUserDir,
  remapLegacyProjectPath,
  resolveGeneratedProjectsDir,
  resolveUserProjectsDir,
  userDirName,
} from '../lib/projectPaths.js';

const WALLET = 'x402:0xfc14c71745859356d23989282fbd24d9fc61c34b';

describe('resolveGeneratedProjectsDir', () => {
  it('defaults to generated-projects under the backend cwd', () => {
    expect(resolveGeneratedProjectsDir({ cwd: '/srv/release', configured: '' }))
      .toBe(path.resolve('/srv/release/generated-projects'));
  });

  it('honors persistent absolute and relative storage configuration', () => {
    expect(resolveGeneratedProjectsDir({ cwd: '/srv/release', configured: '/srv/codebase-data/projects' }))
      .toBe('/srv/codebase-data/projects');
    expect(resolveGeneratedProjectsDir({ cwd: '/srv/release', configured: '../shared/projects' }))
      .toBe(path.resolve('/srv/shared/projects'));
  });
});

describe('userDirName', () => {
  it.each([
    'founder@example.com',
    'first.last+tag@example.co.uk',
    'user_2abcDEF123',
    'anon_12345678',
    'anon_browser-1',
    'anonymous',
    'user-1',
    '__gallery__',
  ])('is identity for already-safe id %s', (id) => {
    expect(userDirName(id)).toBe(id);
  });

  it('maps a wallet id to a colon-free, deterministic segment', () => {
    const name = userDirName(WALLET);
    expect(name).not.toContain(':');
    expect(name).toMatch(/^x402__0xfc14c71745859356d23989282fbd24d9fc61c34b-[0-9a-f]{10}$/);
    expect(userDirName(WALLET)).toBe(name);
    // Already-mapped names are stable under a second pass.
    expect(userDirName(name)).toBe(name);
  });

  it('keeps ids that rewrite alike in separate folders', () => {
    expect(userDirName('a:b')).not.toBe(userDirName('a,b'));
    expect(userDirName('x402:0xabc')).not.toBe(userDirName('x402:0xABC'));
  });

  it.each(['a,b', 'a\\b', 'a b', 'a\tb', 'a\nb', 'a\u0000b', 'a/b', '..', '.', 'a?b#c%d'])(
    'rewrites unsafe id %j into a single safe segment',
    (id) => {
      const name = userDirName(id);
      expect(name).toMatch(/^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$/);
      expect(name).not.toBe(id);
    },
  );

  it('returns an empty name for an empty id', () => {
    expect(userDirName('')).toBe('');
    expect(userDirName(undefined)).toBe('');
  });
});

describe('legacy wallet folder migration', () => {
  let base: string;
  const logger = { info: vi.fn(), warn: vi.fn() };

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'user-dirs-'));
    logger.info.mockClear();
    logger.warn.mockClear();
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  function seedLegacy(project = 'coin-flip-1234abcd') {
    const dir = path.join(base, WALLET, project);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), '<h1>hi</h1>');
    return dir;
  }

  it('renames the legacy folder once and logs it', () => {
    seedLegacy();
    const dir = resolveUserProjectsDir(base, WALLET, { logger });
    expect(dir).toBe(path.join(base, userDirName(WALLET)));
    expect(fs.existsSync(path.join(base, WALLET))).toBe(false);
    expect(fs.readFileSync(path.join(dir!, 'coin-flip-1234abcd', 'index.html'), 'utf8')).toBe('<h1>hi</h1>');
    expect(logger.info).toHaveBeenCalledTimes(1);

    expect(migrateLegacyUserDir(base, WALLET, { logger })).toBe(false);
    expect(resolveUserProjectsDir(base, WALLET, { logger })).toBe(dir);
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it('moves legacy projects next to ones already in the safe folder without overwriting', () => {
    seedLegacy('old-app-1');
    const safe = path.join(base, userDirName(WALLET));
    fs.mkdirSync(path.join(safe, 'new-app-2'), { recursive: true });
    resolveUserProjectsDir(base, WALLET, { logger });
    expect(fs.readdirSync(safe).sort()).toEqual(['new-app-2', 'old-app-1']);
    expect(fs.existsSync(path.join(base, WALLET))).toBe(false);
  });

  it('never touches folders of ids that are already safe', () => {
    fs.mkdirSync(path.join(base, 'alice@x.com', 'app-1'), { recursive: true });
    expect(resolveUserProjectsDir(base, 'alice@x.com', { logger })).toBe(path.join(base, 'alice@x.com'));
    expect(fs.existsSync(path.join(base, 'alice@x.com', 'app-1'))).toBe(true);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('remaps stored legacy relative and absolute project paths onto the migrated folder', () => {
    seedLegacy();
    const expected = path.join(base, userDirName(WALLET), 'coin-flip-1234abcd');
    expect(remapLegacyProjectPath(base, `${WALLET}/coin-flip-1234abcd`, { logger })).toBe(expected);
    expect(remapLegacyProjectPath(base, path.join(base, WALLET, 'coin-flip-1234abcd'), { logger })).toBe(expected);
    expect(fs.existsSync(path.join(expected, 'index.html'))).toBe(true);
    expect(remapLegacyProjectPath(base, 'alice@x.com/app', { logger })).toBe(path.join(base, 'alice@x.com/app'));
    expect(remapLegacyProjectPath(base, '/elsewhere/a:b', { logger })).toBe('/elsewhere/a:b');
  });
});
