import { describe, it, expect } from 'vitest';
import {
  createBranch, switchBranch, diffBranches, commitLog, mergeBranch,
} from '../services/gitService.js';

// Refs that must be rejected by validation BEFORE any git invocation — a
// leading dash is parsed by git as an option (arg injection), and ".." is a
// range/traversal separator. cwd is never reached for these.
const BAD_REFS = ['-D', '--upload-pack=x', '--output=/etc/passwd', '-', '-rf', '..', 'a..b', 'foo/../bar', '', 'has space', 'semi;colon'];
const CWD = '/nonexistent-codebase-test-xyz';

describe('gitService ref validation (git arg-injection guard)', () => {
  it('createBranch rejects unsafe branch names with the validation error', async () => {
    for (const ref of BAD_REFS) {
      expect(await createBranch(CWD, ref)).toEqual({ ok: false, output: '', error: 'invalid git ref' });
    }
  });

  it('switchBranch rejects unsafe branch names', async () => {
    for (const ref of BAD_REFS) {
      expect((await switchBranch(CWD, ref)).error).toBe('invalid git ref');
    }
  });

  it('mergeBranch rejects unsafe source branches', async () => {
    for (const ref of BAD_REFS) {
      expect(await mergeBranch(CWD, ref)).toEqual({ ok: false, conflicts: [] });
    }
  });

  it('diffBranches rejects unsafe from/to', async () => {
    expect(await diffBranches(CWD, '-x', 'main')).toEqual({ summary: '', files: [] });
    expect(await diffBranches(CWD, 'main', '--evil')).toEqual({ summary: '', files: [] });
  });

  it('commitLog rejects an unsafe branch', async () => {
    expect(await commitLog(CWD, '--evil')).toEqual([]);
  });

  it('lets a valid ref through validation (then fails only at git on a bad cwd)', async () => {
    for (const ref of ['main', 'feature/new-thing', 'v1.2.3', 'release_2026', 'a/b/c']) {
      const r = await switchBranch(CWD, ref);
      expect(r.error).not.toBe('invalid git ref'); // passed validation; git itself failed
    }
  });
});
