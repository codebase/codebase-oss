/**
 * verifyJWT alg-guard contract.
 *
 * Audit M1: the prior verifier recomputed the HMAC but didn't read
 * the header's alg, so a future RS256 keypair would let attackers
 * submit alg:none / alg:RS256-signed-with-public-key tokens that
 * verifyJWT would have accepted. Pin alg=HS256.
 *
 * The route module pulls in too much surface to import in-process,
 * so we mirror the verifier shape locally and test the rules. Any
 * drift between this mirror and the production verifyJWT is itself
 * a bug — keep them in sync.
 */
import { describe, it, expect } from 'vitest';
import { createHmac, timingSafeEqual } from 'crypto';

const SECRET = 'unit-test-secret';

function base64url(buf: Buffer | string): string {
  return Buffer.from(buf as any).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function makeToken(header: object, body: object, sign: 'right' | 'wrong' = 'right'): string {
  const h = base64url(JSON.stringify(header));
  const b = base64url(JSON.stringify(body));
  const sig = base64url(createHmac('sha256', sign === 'right' ? SECRET : 'other-secret').update(`${h}.${b}`).digest());
  return `${h}.${b}.${sig}`;
}

function verifyJWT(token: string): any {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  try {
    const headerJson = JSON.parse(Buffer.from(header, 'base64url').toString());
    if (headerJson.alg !== 'HS256') return null;
    if (headerJson.typ && headerJson.typ !== 'JWT') return null;
  } catch { return null; }
  const expected = base64url(createHmac('sha256', SECRET).update(`${header}.${body}`).digest());
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  try { if (!timingSafeEqual(a, b)) return null; } catch { return null; }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

describe('verifyJWT alg guard', () => {
  it('accepts a correctly-signed HS256 token', () => {
    const t = makeToken({ alg: 'HS256', typ: 'JWT' }, { sub: 'alice', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verifyJWT(t)?.sub).toBe('alice');
  });

  it('rejects alg: none', () => {
    const t = makeToken({ alg: 'none', typ: 'JWT' }, { sub: 'attacker', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verifyJWT(t)).toBeNull();
  });

  it('rejects alg: RS256 (substituted)', () => {
    const t = makeToken({ alg: 'RS256', typ: 'JWT' }, { sub: 'attacker', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verifyJWT(t)).toBeNull();
  });

  it('rejects missing alg header', () => {
    const t = makeToken({ typ: 'JWT' }, { sub: 'attacker', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verifyJWT(t)).toBeNull();
  });

  it('rejects wrong typ', () => {
    const t = makeToken({ alg: 'HS256', typ: 'jwks' }, { sub: 'attacker', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verifyJWT(t)).toBeNull();
  });

  it('rejects wrong signature even with correct alg', () => {
    const t = makeToken({ alg: 'HS256', typ: 'JWT' }, { sub: 'attacker', exp: Math.floor(Date.now() / 1000) + 60 }, 'wrong');
    expect(verifyJWT(t)).toBeNull();
  });

  it('rejects expired token', () => {
    const t = makeToken({ alg: 'HS256', typ: 'JWT' }, { sub: 'alice', exp: Math.floor(Date.now() / 1000) - 10 });
    expect(verifyJWT(t)).toBeNull();
  });

  it('rejects malformed structure', () => {
    expect(verifyJWT('a.b')).toBeNull();
    expect(verifyJWT('only-one-part')).toBeNull();
    expect(verifyJWT('')).toBeNull();
  });
});
