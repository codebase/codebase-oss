import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { requireScope } from '../routes/oauth.js';

function run(scopes: string[] | undefined, ...needed: string[]) {
  const req: any = { auth: scopes ? { sub: 'u1', scopes } : undefined };
  const res: any = { status: vi.fn(() => res), json: vi.fn(() => res) };
  const next = vi.fn();
  requireScope(...needed)(req, res, next);
  return { res, next };
}

describe('requireScope (launch T0.8)', () => {
  it('refuses a token that lacks the needed scope with insufficient_scope', () => {
    // An inference-only token used to open Checkout and the Billing Portal.
    const { res, next } = run(['inference'], 'credits');
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'insufficient_scope' }));
  });

  it('passes a token carrying the scope, and session callers with the default set', () => {
    expect(run(['inference', 'projects', 'credits'], 'credits').next).toHaveBeenCalled();
    expect(run(['projects'], 'projects').next).toHaveBeenCalled();
  });

  it('lets admin:* through and treats a missing auth as no scopes', () => {
    expect(run(['admin:*'], 'credits', 'projects').next).toHaveBeenCalled();
    const { res, next } = run(undefined, 'credits');
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
