import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const redisStore = new Map<string, string>();
vi.mock('../lib/redis.js', () => ({
  getRedisClient: () => ({
    set: async (key: string, value: string, mode?: string) => {
      if (mode === 'NX' && redisStore.has(key)) return null;
      redisStore.set(key, value);
      return 'OK';
    },
    del: async (key: string) => {
      redisStore.delete(key);
      return 1;
    },
  }),
}));

import {
  sendMail,
  sendWelcomeEmailOnce,
  sendWaitlistConfirmationOnce,
  setTransportForTesting,
  isEmailEnabled,
} from '../services/mailerService.js';

const sentMessages: Array<Record<string, unknown>> = [];

beforeEach(() => {
  redisStore.clear();
  sentMessages.length = 0;
  setTransportForTesting({
    sendMail: async (msg: Record<string, unknown>) => {
      sentMessages.push(msg);
      return { messageId: `test-${sentMessages.length}` };
    },
  });
});

afterEach(() => {
  setTransportForTesting(null);
  delete process.env.EMAIL_ENABLED;
  delete process.env.EMAIL_DRIVER;
});

describe('mailer driver gate', () => {
  it('is disabled unless EMAIL_ENABLED=true', async () => {
    expect(isEmailEnabled()).toBe(false);
    const result = await sendMail({ to: 'a@b.co', subject: 'x', text: 'x' });
    expect(result).toEqual({ driver: 'disabled', skipped: true });
    expect(sentMessages).toHaveLength(0);
  });

  it('sends through smtp when enabled', async () => {
    process.env.EMAIL_ENABLED = 'true';
    const result = await sendMail({ to: 'a@b.co', subject: 'hello', text: 'hi', html: '<p>hi</p>' });
    expect(result.driver).toBe('smtp');
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toMatchObject({ to: 'a@b.co', subject: 'hello' });
  });
});

describe('welcome email', () => {
  beforeEach(() => {
    process.env.EMAIL_ENABLED = 'true';
  });

  it('sends once and dedupes on repeat sign-ins', async () => {
    const user = { externalId: 'founder@example.com', email: 'founder@example.com', name: 'Ada Lovelace' };
    const first = await sendWelcomeEmailOnce(user);
    const second = await sendWelcomeEmailOnce(user);

    expect(first).toMatchObject({ sent: true, driver: 'smtp' });
    expect(second).toMatchObject({ skipped: true, reason: 'already-sent' });
    expect(sentMessages).toHaveLength(1);
    expect(String(sentMessages[0]!.subject)).toContain('Welcome to Codebase');
    expect(String(sentMessages[0]!.text)).toContain('Ada');
    expect(String(sentMessages[0]!.text)).not.toMatch(/founder seat|limited slots/i);
  });

  it('skips synthetic wallet addresses', async () => {
    const result = await sendWelcomeEmailOnce({
      externalId: '0xabc',
      email: '0xabc@wallet.codebase',
      name: 'Wallet 0xabc',
    });
    expect(result).toMatchObject({ skipped: true, reason: 'no-deliverable-email' });
    expect(sentMessages).toHaveLength(0);
  });

  it('releases the dedupe claim when the send fails, so it retries', async () => {
    setTransportForTesting({
      sendMail: async () => {
        throw new Error('smtp down');
      },
    });
    const user = { externalId: 'retry@example.com', email: 'retry@example.com' };
    const failed = await sendWelcomeEmailOnce(user);
    expect(failed).toMatchObject({ skipped: true, reason: 'error' });

    setTransportForTesting({
      sendMail: async (msg: Record<string, unknown>) => {
        sentMessages.push(msg);
        return { messageId: 'recovered' };
      },
    });
    const retried = await sendWelcomeEmailOnce(user);
    expect(retried).toMatchObject({ sent: true });
    expect(sentMessages).toHaveLength(1);
  });

  it('never sends when email is disabled', async () => {
    process.env.EMAIL_ENABLED = 'false';
    const result = await sendWelcomeEmailOnce({ externalId: 'x@y.co', email: 'x@y.co' });
    expect(result).toMatchObject({ skipped: true, reason: 'email-disabled' });
    expect(sentMessages).toHaveLength(0);
  });
});

describe('waitlist confirmation', () => {
  beforeEach(() => {
    process.env.EMAIL_ENABLED = 'true';
  });

  it('sends once per address and dedupes repeats', async () => {
    const first = await sendWaitlistConfirmationOnce({ email: 'wait@example.com' });
    const second = await sendWaitlistConfirmationOnce({ email: 'Wait@Example.com' });

    expect(first).toMatchObject({ sent: true });
    expect(second).toMatchObject({ skipped: true, reason: 'already-sent' });
    expect(sentMessages).toHaveLength(1);
    expect(String(sentMessages[0]!.subject)).toContain('waitlist');
    expect(String(sentMessages[0]!.text)).not.toMatch(/founder seat|limited slots/i);
  });

  it('rejects undeliverable addresses', async () => {
    const result = await sendWaitlistConfirmationOnce({ email: 'not-an-email' });
    expect(result).toMatchObject({ skipped: true, reason: 'no-deliverable-email' });
    expect(sentMessages).toHaveLength(0);
  });
});
