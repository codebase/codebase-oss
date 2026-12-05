// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeployHistory } from './DeployHistory';

const mocks = vi.hoisted(() => ({ rows: [] as unknown[], fetch: vi.fn() }));

vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: (_ref: unknown, args: unknown) => (args === 'skip' ? undefined : mocks.rows),
}));
vi.mock('@/lib/backendAuth', () => ({ getBackendAuthToken: async () => 'tok' }));
vi.mock('../utils', () => ({ getBackendHttpBase: () => 'https://api.test' }));

const now = Date.now();
const row = (deployId: string, extra: Record<string, unknown> = {}) => ({
  _id: `id-${deployId}`,
  deployId,
  provider: 'codebase',
  status: 'ready',
  url: 'https://p1.codebase.guru',
  createdAt: now,
  completedAt: now,
  live: false,
  ...extra,
});

function renderHistory() {
  render(
    <MantineProvider env="test">
      <DeployHistory projectId="p1" />
    </MantineProvider>,
  );
}

beforeEach(() => {
  mocks.fetch.mockReset();
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DeployHistory', () => {
  it('marks the live Codebase deploy and offers rollback only on other ready Codebase deploys', () => {
    mocks.rows = [
      row('cb-3', { live: true }),
      row('cb-2'),
      row('cb-1', { status: 'error', url: undefined, error: 'build failed' }),
      row('v-1', { provider: 'vercel', url: 'https://x.vercel.app' }),
    ];
    renderHistory();

    expect(screen.getAllByText('Live')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Roll back to this' })).toHaveLength(1);
  });

  it('asks for confirmation, then rolls back through the backend', async () => {
    mocks.rows = [row('cb-3', { live: true }), row('cb-2')];
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ deployId: 'cb-4' }), { status: 200 }));
    renderHistory();

    fireEvent.click(screen.getByRole('button', { name: 'Roll back to this' }));
    expect(mocks.fetch).not.toHaveBeenCalled();
    const confirm = await screen.findByRole('button', { name: 'Roll back' });
    fireEvent.click(confirm);

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
    const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.test/api/deploy/codebase/deploys/cb-2/rollback');
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', headers: { Authorization: 'Bearer tok' } });
  });

  it('shows the refusal when a rollback fails', async () => {
    mocks.rows = [row('cb-3', { live: true }), row('cb-2')];
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Those files were removed.' }), { status: 409 }));
    renderHistory();

    fireEvent.click(screen.getByRole('button', { name: 'Roll back to this' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Roll back' }));

    expect(await screen.findByText('Those files were removed.')).toBeVisible();
  });
});
