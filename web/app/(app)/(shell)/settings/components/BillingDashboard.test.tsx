// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authenticated: false, query: vi.fn() }));
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: mocks.authenticated, isLoading: !mocks.authenticated }),
  useQuery: mocks.query,
}));
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));

import { BillingDashboard } from './BillingDashboard';

function dashboard(userId = 'usage-user') {
  return <MantineProvider><BillingDashboard userId={userId} /></MantineProvider>;
}

beforeEach(() => {
  mocks.authenticated = false;
  mocks.query.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('usage authentication readiness', () => {
  it('skips every private read until Convex authentication is ready', () => {
    const view = render(dashboard());
    expect(mocks.query.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(mocks.query.mock.calls.every((call) => call[1] === 'skip')).toBe(true);
    expect(screen.getByRole('status', { name: 'Loading usage' })).toBeVisible();

    mocks.query.mockClear();
    mocks.authenticated = true;
    view.rerender(dashboard());
    expect(mocks.query.mock.calls.slice(-3).map((call) => call[1])).toEqual([
      { userId: 'usage-user', windowDays: 30 },
      { userId: 'usage-user' },
      { userId: 'usage-user' },
    ]);
  });

  it('does not replace slow authentication with fabricated empty usage', () => {
    render(dashboard());
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByRole('status', { name: 'Loading usage' })).toBeVisible();
    expect(screen.queryByText('summary.totalTokens')).toBeNull();
    expect(mocks.query.mock.calls.every((call) => call[1] === 'skip')).toBe(true);
  });

  it('returns to skipped reads and loading if authentication is lost', () => {
    mocks.authenticated = true;
    const view = render(dashboard());
    mocks.query.mockClear();
    mocks.authenticated = false;
    view.rerender(dashboard());
    act(() => vi.advanceTimersByTime(10_000));
    expect(mocks.query.mock.calls.every((call) => call[1] === 'skip')).toBe(true);
    expect(screen.getByRole('status', { name: 'Loading usage' })).toBeVisible();
  });
});
