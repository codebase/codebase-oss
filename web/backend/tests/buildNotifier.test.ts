import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sent: [] as Array<Record<string, unknown>>,
  redis: new Map<string, string>(),
  failSend: false,
  optedIn: true,
  emailEnabled: true,
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: async () => ({
    notifyBuildComplete: mocks.optedIn,
    email: 'builder@gmail.com',
  }),
}));

vi.mock('../lib/redis.js', () => ({
  getRedisClient: () => ({
    set: async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && mocks.redis.has(key)) return null;
      mocks.redis.set(key, value);
      return 'OK';
    },
    del: async (key: string) => Number(mocks.redis.delete(key)),
  }),
}));

vi.mock('../services/mailerService.js', () => ({
  isEmailEnabled: () => mocks.emailEnabled,
  sendMail: async (message: Record<string, unknown>) => {
    if (mocks.failSend) throw new Error('smtp unavailable');
    mocks.sent.push(message);
    return { driver: 'smtp', messageId: `message-${mocks.sent.length}` };
  },
}));

import { notifyBuildTerminal } from '../services/buildNotifier.js';

const base = {
  userId: 'google-user-1',
  projectId: 'project-1',
  appName: 'Launch Board',
  sessionId: 'session-1',
  buildNumber: 1,
} as const;

describe('terminal build email notifications', () => {
  beforeEach(() => {
    mocks.sent.length = 0;
    mocks.redis.clear();
    mocks.failSend = false;
    mocks.optedIn = true;
    mocks.emailEnabled = true;
  });

  it('sends success and failure copy without exposing a raw failure payload', async () => {
    const success = await notifyBuildTerminal({ ...base, outcome: 'success' });
    const failed = await notifyBuildTerminal({
      ...base,
      buildNumber: 2,
      outcome: 'failed',
      failureReason: 'SECRET provider response',
    } as any);

    expect(success).toMatchObject({ sent: true, outcome: 'success' });
    expect(failed).toMatchObject({ sent: true, outcome: 'failed' });
    expect(mocks.sent).toHaveLength(2);
    expect(mocks.sent[0]).toMatchObject({ to: 'builder@gmail.com', subject: 'Launch Board is ready' });
    expect(mocks.sent[1]).toMatchObject({ to: 'builder@gmail.com', subject: 'Launch Board needs attention' });
    expect(JSON.stringify(mocks.sent)).not.toContain('SECRET provider response');
    expect(String(mocks.sent[1]?.text)).toContain('/settings/notifications');
  });

  it('dedupes the same terminal build while allowing the next build number', async () => {
    const first = await notifyBuildTerminal({ ...base, outcome: 'success' });
    const duplicate = await notifyBuildTerminal({ ...base, outcome: 'success' });
    const next = await notifyBuildTerminal({ ...base, buildNumber: 2, outcome: 'success' });

    expect(first).toMatchObject({ sent: true });
    expect(duplicate).toEqual({ skipped: true, reason: 'already-sent' });
    expect(next).toMatchObject({ sent: true });
    expect(mocks.sent).toHaveLength(2);
  });

  it('releases the dedupe claim after SMTP failure so a retry can send', async () => {
    mocks.failSend = true;
    expect(await notifyBuildTerminal({ ...base, outcome: 'failed' }))
      .toEqual({ skipped: true, reason: 'send-failed' });

    mocks.failSend = false;
    expect(await notifyBuildTerminal({ ...base, outcome: 'failed' }))
      .toMatchObject({ sent: true, outcome: 'failed' });
    expect(mocks.sent).toHaveLength(1);
  });

  it('fails closed without a stable build identity or an enabled preference', async () => {
    expect(await notifyBuildTerminal({ ...base, sessionId: '', outcome: 'success' }))
      .toEqual({ skipped: true, reason: 'missing-build-identity' });
    mocks.optedIn = false;
    expect(await notifyBuildTerminal({ ...base, outcome: 'success' }))
      .toEqual({ skipped: true, reason: 'not-opted-in' });
    expect(mocks.sent).toHaveLength(0);
  });

  it('wires both non-cancelled terminal outcomes and keeps cancellation silent', () => {
    const source = readFileSync(path.resolve(__dirname, '../agent/nativeStreamProcessor.js'), 'utf8');

    expect(source).toMatch(/if \(!aborted\) \{\s*import\('\.\.\/services\/buildNotifier\.js'\)/);
    expect(source).toMatch(/notifyBuildTerminal\(\{/);
    expect(source).toMatch(/outcome: failed \? 'failed' : 'success'/);
    expect(source).toMatch(/buildNumber: session\.currentRoutingReceipt\?\.buildNumber \|\| session\.buildCount \|\| 1/);
  });
});
