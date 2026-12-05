import { describe, expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import Page from './page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { digest: url });
  }),
}));

describe('/workspace redirect', () => {
  it('redirects to a server-generated workspace id and preserves query params', async () => {
    await expect(
      Page({
        searchParams: Promise.resolve({
          scaffold: 'react',
          tag: ['one', 'two'],
          empty: undefined,
        }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT');

    expect(redirect).toHaveBeenCalledTimes(1);
    expect(vi.mocked(redirect).mock.calls[0]?.[0]).toMatch(
      /^\/workspace\/[0-9a-f-]{36}\?scaffold=react&tag=one&tag=two&new=1$/,
    );
  });
});
