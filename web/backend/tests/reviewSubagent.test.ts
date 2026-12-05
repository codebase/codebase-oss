/**
 * Review subagent — verdict parsing. The reviewer's text must reduce to a
 * reliable PASS/PARTIAL/FAIL so the gate can decide whether to run a fix pass.
 */
import { describe, it, expect, vi } from 'vitest';
// @ts-ignore — JS module
import { parseReviewVerdict } from '../agent/reviewSubagent.js';

describe('parseReviewVerdict', () => {
  it('parses a clean PASS with no issues', () => {
    const r = parseReviewVerdict('ISSUES:\n- none\n\nVERDICT: PASS');
    expect(r.verdict).toBe('PASS');
    expect(r.issues.toLowerCase()).toContain('none');
  });

  it('parses FAIL and captures the issues block', () => {
    const text = 'I read app/page.tsx.\n\nISSUES:\n- The submit button has no onClick (app/page.tsx)\n- Tip amount never parsed\n\nVERDICT: FAIL';
    const r = parseReviewVerdict(text);
    expect(r.verdict).toBe('FAIL');
    expect(r.issues).toContain('onClick');
    expect(r.issues).toContain('Tip amount');
  });

  it('parses PARTIAL', () => {
    const r = parseReviewVerdict('ISSUES:\n- empty state missing\n\nVERDICT: PARTIAL');
    expect(r.verdict).toBe('PARTIAL');
  });

  it('is case-insensitive on the verdict', () => {
    expect(parseReviewVerdict('verdict: fail').verdict).toBe('FAIL');
  });

  it('fails OPEN (PASS) when no verdict line is present — never blocks on a malformed review', () => {
    const r = parseReviewVerdict('the build looks fine to me');
    expect(r.verdict).toBe('PASS');
  });
});

describe('runReviewSubagent billing', () => {
  it('buckets reviewer usage under the model that served it', async () => {
    // @ts-ignore — JS module
    const { runReviewSubagent } = await import('../agent/reviewSubagent.js');
    const os = await import('node:os');
    const session: any = {
      sessionId: 's', provider: 'deepseek', model: 'd4f',
      _buildTokens: { input: 0, output: 0, cachedInput: 0 },
    };
    const provider = {
      streamChat: async function* () {
        yield { choices: [{ delta: { content: 'ISSUES:\n- none\n\nVERDICT: PASS' }, finish_reason: 'stop' }] };
        yield { choices: [], usage: { prompt_tokens: 400, completion_tokens: 20 }, servedModel: 'deepseek-v4-pro' };
      },
    };
    const review = await runReviewSubagent({
      session, provider, projectRoot: os.tmpdir(), originalRequest: 'a todo app',
    });
    expect(review?.verdict).toBe('PASS');
    expect(session._buildTokens.byModel).toEqual({
      'deepseek-v4-pro': { input: 400, output: 20, cachedInput: 0 },
    });
  });

  it('reports activity to the build idle watchdog while it streams', async () => {
    // @ts-ignore — JS module
    const { runReviewSubagent } = await import('../agent/reviewSubagent.js');
    const os = await import('node:os');
    const onActivity = vi.fn();
    const provider = {
      streamChat: async function* () {
        yield { choices: [{ delta: { content: 'VERDICT: PASS' }, finish_reason: 'stop' }] };
      },
    };
    await runReviewSubagent({
      session: { sessionId: 's', provider: 'deepseek', model: 'd4f' },
      provider,
      projectRoot: os.tmpdir(),
      originalRequest: 'x',
      onActivity,
    });
    expect(onActivity).toHaveBeenCalled();
  });
});
