/**
 * Events sent to Sentry must not carry credentials, query strings (preview
 * tokens, OAuth codes) or request bodies (prompts, secrets being saved).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { scrubSentryEvent } from '../lib/sentry.js';

describe('scrubSentryEvent', () => {
  it('removes credential headers, query strings, cookies and bodies', () => {
    const event = scrubSentryEvent({
      request: {
        url: 'https://codebase.design/oauth/token?code=abc&pt=preview-token',
        query_string: 'code=abc&pt=preview-token',
        cookies: { 'next-auth.session-token': 'x' },
        data: '{"value":"sk-live-secret"}',
        headers: {
          authorization: 'Bearer t',
          cookie: 'a=b',
          'x-api-key': 'cb_live_x',
          'x-admin-token': 'admin',
          'x-internal-auth': 'internal',
          'x-qa-token': 'qa',
          'proxy-authorization': 'Basic x',
          'user-agent': 'kept',
        },
      },
    });
    expect(event.request.url).toBe('https://codebase.design/oauth/token');
    expect(event.request.query_string).toBeUndefined();
    expect(event.request.cookies).toBeUndefined();
    expect(event.request.data).toBeUndefined();
    expect(event.request.headers).toEqual({ 'user-agent': 'kept' });
  });

  it('passes through events without a request', () => {
    expect(scrubSentryEvent({ message: 'x' })).toEqual({ message: 'x' });
  });
});
