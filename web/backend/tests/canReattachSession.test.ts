/**
 * canReattachSession — WS session ownership rule (H3 / code-f24q).
 *
 * The in-memory reconnect path used to OVERWRITE the session owner with
 * whoever reconnected, so anyone who learned a live session UUID could take
 * it over. This predicate is the fail-closed rule shared with the disk
 * restore path: a real-user session is reattachable only by that same user
 * (or a QA admin session); an anonymous session only by the browser holding
 * the signed anonymous cookie that created it.
 */
import { describe, it, expect } from 'vitest';
// @ts-ignore — plain-JS module
import { canReattachSession, isAnonymousUserId, isClaimableBy } from '../agent/sessionManager.js';

describe('canReattachSession', () => {
  it('refuses a different real user (the takeover)', () => {
    expect(canReattachSession('alice@example.com', 'attacker@example.com')).toBe(false);
  });

  it('refuses an anonymous caller attaching to a real-user session', () => {
    expect(canReattachSession('alice@example.com', 'anon_deadbeef')).toBe(false);
    expect(canReattachSession('alice@example.com', undefined)).toBe(false);
    expect(canReattachSession('alice@example.com', 'anonymous')).toBe(false);
  });

  it('allows the same real user to reconnect', () => {
    expect(canReattachSession('alice@example.com', 'alice@example.com')).toBe(true);
  });

  it('binds an anonymous session to the signed cookie of the browser that created it', () => {
    // The sessionId used to be the bearer token: anon_222 attaching to
    // anon_111's session was allowed. Only the same signed cookie may now.
    const bound = { ownerBinding: 'binding-a' };
    expect(canReattachSession('anon_111', 'anon_222', bound)).toBe(false);
    expect(canReattachSession('anon_111', 'anon_111', bound)).toBe(false); // knowing the anon id is not enough
    expect(canReattachSession('anon_111', 'anon_111', { ...bound, callerBinding: 'binding-b' })).toBe(false);
    expect(canReattachSession('anon_111', 'anon_111', { ...bound, callerBinding: 'binding-a' })).toBe(true);
    // Same browser after it rotated its display id: still the same cookie.
    expect(canReattachSession('anon_111', 'anon_999', { ...bound, callerBinding: 'binding-a' })).toBe(true);
  });

  it('falls back to the owning anon id for sessions persisted before binding existed', () => {
    expect(canReattachSession('anon_111', 'anon_222')).toBe(false);
    expect(canReattachSession('anon_111', 'anon_111')).toBe(true);
    expect(canReattachSession('anon_111', 'anon_111', { callerBinding: 'binding-a' })).toBe(true);
    expect(canReattachSession(undefined, 'anon_222')).toBe(true);
  });

  it('refuses a real user claiming an anonymous session via reconnect', () => {
    // Owner anon, caller real → not both anon, not same, owner set → refuse.
    expect(canReattachSession('anon_111', 'alice@example.com')).toBe(false);
  });

  it('allows a QA admin session to attach to anything', () => {
    expect(canReattachSession('alice@example.com', 'attacker@example.com', { isQaSession: true })).toBe(true);
    expect(canReattachSession('alice@example.com', 'anon_x', { isQaSession: true })).toBe(true);
  });

  it('allows attaching to an unowned session', () => {
    expect(canReattachSession(undefined, 'alice@example.com')).toBe(true);
    expect(canReattachSession(null, 'alice@example.com')).toBe(true);
    expect(canReattachSession('', 'alice@example.com')).toBe(true);
  });

  it('isAnonymousUserId classifies correctly', () => {
    expect(isAnonymousUserId('anon_abc')).toBe(true);
    expect(isAnonymousUserId('anonymous')).toBe(true);
    expect(isAnonymousUserId(undefined)).toBe(true);
    expect(isAnonymousUserId('alice@example.com')).toBe(false);
  });
});

describe('anonymous claim after sign-in (product audit B2)', () => {
  it('lets a signed-in caller attach when they present the owning anonymous id', () => {
    expect(canReattachSession('anon_abc', 'user@example.com', { claimAnonId: 'anon_abc' })).toBe(true);
    expect(isClaimableBy('anon_abc', 'user@example.com', 'anon_abc')).toBe(true);
  });

  it('refuses a claim that does not match, is not anonymous, or comes from an anonymous caller', () => {
    expect(canReattachSession('anon_abc', 'user@example.com', { claimAnonId: 'anon_other' })).toBe(false);
    expect(canReattachSession('user-b', 'user@example.com', { claimAnonId: 'user-b' })).toBe(false);
    // Anonymous-to-anonymous attach is the pre-existing rule; it is not a claim.
    expect(isClaimableBy('anon_abc', 'anon_zzz', 'anon_abc')).toBe(false);
    expect(isClaimableBy('anon_abc', 'user@example.com', null)).toBe(false);
  });

  it('a claim on a bound session needs the same signed cookie, not just the anon id', () => {
    const bound = { ownerBinding: 'binding-a' };
    expect(isClaimableBy('anon_abc', 'user@example.com', 'anon_abc', bound)).toBe(false);
    expect(isClaimableBy('anon_abc', 'user@example.com', 'anon_abc', { ...bound, callerBinding: 'binding-b' })).toBe(false);
    expect(isClaimableBy('anon_abc', 'user@example.com', 'anon_abc', { ...bound, callerBinding: 'binding-a' })).toBe(true);
    expect(canReattachSession('anon_abc', 'attacker@example.com', { claimAnonId: 'anon_abc', ...bound })).toBe(false);
    expect(canReattachSession('anon_abc', 'user@example.com', {
      claimAnonId: 'anon_abc', ownerBinding: 'binding-a', callerBinding: 'binding-a',
    })).toBe(true);
  });
});
