// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  billing: { planName: 'Free', monthlyCredits: 1000, planCredits: 0, creditsRemaining: 0 },
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: { id: 'meter-user', name: 'Meter User' } } }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/projects' }));
vi.mock('convex/react', () => ({ useQuery: () => ({ billing: mocks.billing, preferences: { theme: 'dark' } }) }));
vi.mock('@/lib/hooks', () => ({ useBreakpoint: () => ({ rawIsMobile: false }) }));
vi.mock('@/lib/hooks/useConvex', () => ({ useConvexBalance: () => null }));
vi.mock('@/lib/trpc', () => ({ trpc: { credits: { balance: { useQuery: () => ({ data: undefined, isLoading: false }) } } } }));
vi.mock('@/lib/auth-client', () => ({ signInWithGoogle: vi.fn(), signInWithGitHub: vi.fn(), signInWithDiscord: vi.fn(), logout: vi.fn() }));
vi.mock('@/lib/backendAuth', () => ({ getBackendAuthToken: vi.fn() }));

import { UserMenu } from './UserMenu';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

async function openMenu() {
  render(<MantineProvider><UserMenu /></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: /Account menu for Meter User/ }));
  await waitFor(() => expect(screen.getByText('Credits left')).toBeVisible());
}

describe('account credit meter', () => {
  it('keeps an exhausted balance and full usage bar visible with a top-up action', async () => {
    mocks.billing = { planName: 'Free', monthlyCredits: 1000, planCredits: 0, creditsRemaining: 0 };
    await openMenu();
    expect(screen.getByRole('progressbar', { name: 'Plan credits used' })).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('No credits left')).toBeVisible();
    expect(screen.getByText('0', { exact: true })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Top up' })).toHaveAttribute('href', '/settings/billing');
  });

  it('shows purchased credits without making the monthly meter look unused', async () => {
    mocks.billing = { planName: 'Pro', monthlyCredits: 2000, planCredits: 500, creditsRemaining: 3500 };
    await openMenu();
    expect(screen.getByRole('progressbar', { name: 'Plan credits used' })).toHaveAttribute('aria-valuenow', '75');
    expect(screen.getByText('3,500')).toBeVisible();
    expect(screen.queryByText('No credits left')).toBeNull();
  });

  it('still shows zero and recovery actions when no monthly allowance applies', async () => {
    mocks.billing = { planName: 'Free', monthlyCredits: 0, planCredits: 0, creditsRemaining: 0 };
    await openMenu();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('No credits left')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Top up' })).toBeVisible();
  });
});
