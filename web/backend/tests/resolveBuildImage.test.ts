import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_BUILD_IMAGE,
  SEEDED_INSTALL_PREFIX,
  resolveBuildImage,
} from '../services/buildSandbox.js';

afterEach(() => {
  delete process.env.SANDBOX_SCAFFOLD_IMAGES;
});

describe('resolveBuildImage', () => {
  it('uses the default image when no scaffold map is configured', () => {
    expect(resolveBuildImage('scaffold-react')).toEqual({
      image: DEFAULT_BUILD_IMAGE,
      seeded: false,
    });
  });

  it('selects the warm image for a mapped scaffold only', () => {
    process.env.SANDBOX_SCAFFOLD_IMAGES = JSON.stringify({
      'scaffold-react': 'codebase-build-sandbox:scaffold-react-v1',
    });
    expect(resolveBuildImage('scaffold-react')).toEqual({
      image: 'codebase-build-sandbox:scaffold-react-v1',
      seeded: true,
    });
    expect(resolveBuildImage('scaffold-next')).toEqual({
      image: DEFAULT_BUILD_IMAGE,
      seeded: false,
    });
    expect(resolveBuildImage(undefined)).toEqual({
      image: DEFAULT_BUILD_IMAGE,
      seeded: false,
    });
  });

  it('falls back safely on a malformed map', () => {
    process.env.SANDBOX_SCAFFOLD_IMAGES = 'not-json{';
    expect(resolveBuildImage('scaffold-react')).toEqual({
      image: DEFAULT_BUILD_IMAGE,
      seeded: false,
    });
  });

  it('keeps the seed copy inside the current project cache', () => {
    // The destination is private to one project and removed after install.
    // A shared writable cache would reopen cross-build cache poisoning.
    expect(SEEDED_INSTALL_PREFIX).toContain('/opt/npm-seed-cache');
    expect(SEEDED_INSTALL_PREFIX).toContain('/build/.codebase/npm-cache');
    expect(SEEDED_INSTALL_PREFIX).not.toContain('-v ');
  });
});
