import { describe, expect, it } from 'vitest';
import { api, internal } from '../_generated/api';
import { testAnon } from './auth.helpers';

async function setInviteOnly(t: ReturnType<typeof testAnon>) {
  await t.run(async (ctx) => {
    await ctx.db.insert('platformSettings', {
      key: 'main',
      launchMode: 'invite-only',
      invitesPerUser: 2,
      updatedAt: Date.now(),
    });
  });
}

async function createInvite(t: ReturnType<typeof testAnon>, code = 'launch42') {
  const creatorId = await t.mutation(api.users.getOrCreate, { externalId: 'inviter@example.com' });
  await t.run(async (ctx) => {
    await ctx.db.insert('inviteCodes', { code, createdBy: creatorId, createdAt: Date.now() });
  });
  return creatorId;
}

describe('users.authorizeSignIn', () => {
  it('allows open registration without a code', async () => {
    const t = testAnon();
    const result = await t.mutation(internal.users.authorizeSignIn, {
      externalId: 'open@example.com',
      email: 'open@example.com',
    });
    expect(result).toMatchObject({ allowed: true, reason: 'open', isNew: true });
    expect(await t.query(api.users.getByExternalId, { externalId: 'open@example.com' })).not.toBeNull();
  });

  it('blocks a new user without an invite in invite-only mode', async () => {
    const t = testAnon();
    await setInviteOnly(t);
    const result = await t.mutation(internal.users.authorizeSignIn, { externalId: 'blocked@example.com' });
    expect(result).toMatchObject({ allowed: false, reason: 'invite_required' });
    expect(await t.query(api.users.getByExternalId, { externalId: 'blocked@example.com' })).toBeNull();
  });

  it('blocks invalid codes without provisioning a user', async () => {
    const t = testAnon();
    await setInviteOnly(t);
    const result = await t.mutation(internal.users.authorizeSignIn, {
      externalId: 'invalid@example.com',
      inviteCode: 'not-real',
    });
    expect(result).toMatchObject({ allowed: false, reason: 'invite_invalid' });
    expect(await t.query(api.users.getByExternalId, { externalId: 'invalid@example.com' })).toBeNull();
  });

  it('atomically provisions the user and consumes a valid code', async () => {
    const t = testAnon();
    await setInviteOnly(t);
    const inviterId = await createInvite(t);
    const result = await t.mutation(internal.users.authorizeSignIn, {
      externalId: 'invited@example.com',
      email: 'invited@example.com',
      inviteCode: ' LAUNCH42 ',
    });
    expect(result).toMatchObject({ allowed: true, reason: 'invite_redeemed', inviteRedeemed: true });
    const user = await t.run(async (ctx) => ctx.db
      .query('users')
      .withIndex('by_externalId', (q) => q.eq('externalId', 'invited@example.com'))
      .unique());
    expect(user).toMatchObject({ invitedByUserId: inviterId, invitedViaCode: 'launch42' });
  });

  it('rejects replay of a consumed code', async () => {
    const t = testAnon();
    await setInviteOnly(t);
    await createInvite(t);
    await t.mutation(internal.users.authorizeSignIn, { externalId: 'first@example.com', inviteCode: 'launch42' });
    const replay = await t.mutation(internal.users.authorizeSignIn, {
      externalId: 'second@example.com',
      inviteCode: 'launch42',
    });
    expect(replay).toMatchObject({ allowed: false, reason: 'invite_used' });
    expect(await t.query(api.users.getByExternalId, { externalId: 'second@example.com' })).toBeNull();
  });

  it('always allows an existing user without another invite', async () => {
    const t = testAnon();
    await t.mutation(api.users.getOrCreate, { externalId: 'existing@example.com' });
    await setInviteOnly(t);
    const result = await t.mutation(internal.users.authorizeSignIn, { externalId: 'existing@example.com' });
    expect(result).toMatchObject({ allowed: true, reason: 'existing_user', isNew: false });
  });
});

describe('invites.getMyInviteCodes', () => {
  it('requires a token-bound caller identity', async () => {
    const t = testAnon();
    await expect(t.query(api.invites.getMyInviteCodes, {})).rejects.toThrow('Unauthenticated');
  });

  it('returns only the authenticated caller\'s codes', async () => {
    const base = testAnon();
    const owner = base.withIdentity({ subject: 'owner@example.com' });
    const other = base.withIdentity({ subject: 'other@example.com' });
    const ownerId = await base.mutation(api.users.getOrCreate, { externalId: 'owner@example.com' });
    await base.mutation(api.users.getOrCreate, { externalId: 'other@example.com' });
    await base.run(async (ctx) => {
      await ctx.db.insert('inviteCodes', {
        code: 'private1',
        createdBy: ownerId,
        createdAt: Date.now(),
      });
    });

    await expect(owner.query(api.invites.getMyInviteCodes, {})).resolves.toEqual([
      expect.objectContaining({ code: 'private1', used: false }),
    ]);
    await expect(other.query(api.invites.getMyInviteCodes, {})).resolves.toEqual([]);
  });
});
