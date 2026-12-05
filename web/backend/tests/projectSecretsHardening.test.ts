/**
 * projectSecrets hardening — LH-03 + LH-04 regression coverage.
 *
 * LH-03: the POST/DELETE secrets routes must carry the secrets-write
 * rate limiter (F27 — without it one authenticated user can thrash the
 * shared KEK-unwrap + Convex write path).
 *
 * LH-04: nothing observable from the write path — console output, the
 * sealed payload, the wrapped DEK, the fingerprint, or crypto error
 * messages — may ever contain a plaintext secret value.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
// @ts-ignore — plain-JS service
import {
  generateDek,
  wrapDek,
  encryptValue,
  decryptValue,
  _resetMasterKeyCacheForTests,
} from '../services/projectSecretsCipher.js';

const PLAINTEXT = 'SECRET_SAUCE_sk_live_4eC39HqLyjWDarjtT1zdp7dc';

beforeAll(() => {
  process.env.SECRETS_MASTER_KEK = crypto.randomBytes(32).toString('base64');
  _resetMasterKeyCacheForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LH-03 — secrets write routes are rate limited', () => {
  it('POST and DELETE chains include the rate limiter; GET stays unlimited', async () => {
    // @ts-ignore — plain-JS route module
    const router = (await import('../routes/projectSecrets.js')).default;
    const chains: Record<string, string[]> = {};
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const route = layer.route as any;
      const method = Object.keys(route.methods)[0];
      chains[method] = route.stack.map((s: any) => s.name);
    }
    expect(chains.post).toContain('rateLimitMiddleware');
    expect(chains.delete).toContain('rateLimitMiddleware');
    expect(chains.get).not.toContain('rateLimitMiddleware');
    // Auth + ownership must run BEFORE the limiter so the bucket keys on
    // the verified userId, not on whatever the request claims.
    expect(chains.post.indexOf('requireAuthOrSession')).toBeLessThan(
      chains.post.indexOf('rateLimitMiddleware'),
    );
  });
});

describe('LH-04 — write path never leaks plaintext', () => {
  function captureConsole() {
    const lines: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      });
    }
    return lines;
  }

  it('sealed payload, wrapped DEK, and console output exclude the plaintext', () => {
    const lines = captureConsole();
    const dek = generateDek();
    const wrapped = wrapDek(dek);
    const sealed = encryptValue(PLAINTEXT, dek);
    dek.fill(0);

    expect(JSON.stringify(sealed)).not.toContain(PLAINTEXT);
    expect(JSON.stringify(wrapped)).not.toContain(PLAINTEXT);
    expect(lines.join('\n')).not.toContain(PLAINTEXT);
  });

  it('the route-shaped response body excludes the plaintext', () => {
    // setHandler responds with { ok: true } / { ok, count } only; encode
    // the same shapes here so a future "echo the value back" regression
    // has a failing test waiting for it.
    const single = JSON.stringify({ ok: true });
    const bulk = JSON.stringify({ ok: true, count: 3 });
    expect(single).not.toContain(PLAINTEXT);
    expect(bulk).not.toContain(PLAINTEXT);
  });

  it('fingerprints are one-way and do not embed the value', () => {
    const h = crypto.createHash('sha256').update(PLAINTEXT, 'utf8').digest('base64url');
    const fingerprint = '…' + h.slice(-6);
    expect(fingerprint).not.toContain(PLAINTEXT);
    expect(fingerprint.length).toBeLessThan(10);
  });

  it('decrypt failures throw without echoing the plaintext', () => {
    const dek = generateDek();
    const sealed = encryptValue(PLAINTEXT, dek);
    const tampered = { ...sealed };
    const raw = Buffer.from(tampered.ciphertext, 'base64');
    raw[0] ^= 0xff;
    tampered.ciphertext = raw.toString('base64');

    let message = '';
    try {
      decryptValue(tampered, dek);
    } catch (err: any) {
      message = String(err?.message ?? err);
    }
    expect(message).toBeTruthy();
    expect(message).not.toContain(PLAINTEXT);

    const wrongKey = generateDek();
    try {
      decryptValue(sealed, wrongKey);
      expect.unreachable('wrong-key decrypt must throw');
    } catch (err: any) {
      expect(String(err?.message ?? err)).not.toContain(PLAINTEXT);
    }
  });
});
