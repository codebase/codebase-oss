/**
 * Q-50 unit tests for the Convex ownership helpers. These exercise the
 * pure, ctx-free functions (`assertOwnership`, `OwnershipError`) so they
 * can run in the frontend vitest runner without spinning up convex-test.
 */
import { describe, it, expect } from 'vitest';
import { assertOwnership, OwnershipError } from '@/convex/authHelpers';

describe('assertOwnership (Q-50)', () => {
  it('returns the row when caller matches the owner', async () => {
    const row = { userId: 'u1', data: 'hi' };
    const out = await assertOwnership({
      row,
      callerUserId: 'u1',
      kind: 'projects',
    });
    expect(out).toBe(row);
  });

  it('throws OwnershipError when the row is missing', async () => {
    await expect(
      assertOwnership({
        row: null as { userId: string } | null,
        callerUserId: 'u1',
        kind: 'projects',
      })
    ).rejects.toBeInstanceOf(OwnershipError);
  });

  it('throws OwnershipError when the row has no userId', async () => {
    await expect(
      assertOwnership({
        row: { data: 'orphan' } as { userId?: string; data: string },
        callerUserId: 'u1',
        kind: 'projects',
      })
    ).rejects.toBeInstanceOf(OwnershipError);
  });

  it('throws OwnershipError when userIds disagree', async () => {
    const row = { userId: 'u2' };
    await expect(
      assertOwnership({ row, callerUserId: 'u1', kind: 'projects' })
    ).rejects.toBeInstanceOf(OwnershipError);
  });

  it('exposes a code attribute backends can map to 403', async () => {
    try {
      await assertOwnership({
        row: { userId: 'u2' },
        callerUserId: 'u1',
        kind: 'projects',
      });
      throw new Error('expected throw');
    } catch (err) {
      expect((err as { code: string }).code).toBe('ownership_violation');
    }
  });
});
