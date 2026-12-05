// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock('../utils', () => ({ getBackendHttpBase: () => 'https://api.test' }));
vi.mock('@/lib/backendAuth', () => ({ getBackendAuthToken: async () => 'tok' }));
vi.mock('../contexts/WorkspaceContext', () => ({ useOptionalWorkspace: () => null }));
vi.mock('./DeployHistory', () => ({ DeployHistory: () => <div data-testid="deploy-history" /> }));

import { DeployModal } from './DeployModal';

const URL = 'https://p1.codebase.guru';
const LISTING = {
  name: 'Tip Jar', tagline: 'Pay on Base', description: 'A tip page.', category: 'finance', primaryUrl: URL,
  iconUrl: `${URL}/farcaster-icon.png`, ogImageUrl: null, baseDevUrl: 'https://base.dev', limits: { name: 32, tagline: 30, description: 170 },
};

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

const ACCEPTED = (deployId: string) => jsonResponse({ deployId, provider: 'codebase', status: 'building', poll: `/api/deploy/codebase/${deployId}` }, 202);

function renderModal(props: Partial<React.ComponentProps<typeof DeployModal>> = {}) {
  return render(
    <MantineProvider env="test">
      <DeployModal provider="codebase" userId="u1" projectId="p1" connected onClose={() => {}} {...props} />
    </MantineProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  mocks.fetch.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DeployModal (Base publish)', () => {
  it('opens the launch checklist with the listing the publish returned', async () => {
    mocks.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') {
        expect(url).toBe('https://api.test/api/deploy/codebase');
        expect(JSON.parse(String(init.body))).toEqual({ userId: 'u1', projectId: 'p1', name: 'p1' });
        return ACCEPTED('cb-1');
      }
      if (url === 'https://api.test/api/deploy/codebase/cb-1') {
        return jsonResponse({ deployId: 'cb-1', provider: 'codebase', url: URL, status: 'ready', listing: LISTING });
      }
      if (url.endsWith('/builder-code')) return jsonResponse({ builderCode: null, platformCode: false, appliesOnNextPublish: true, getCodeUrl: 'https://base.dev' });
      if (url.endsWith('/farcaster')) return jsonResponse({ domain: 'p1.codebase.guru', manifestUrl: `${URL}/.well-known/farcaster.json`, signTool: 'https://farcaster.xyz/~/developers/mini-apps/manifest', signed: false, fid: null, live: true });
      return jsonResponse({ error: `unexpected ${url}` }, 500);
    });
    renderModal({ baseApp: true });
    expect(screen.getByText('Publish Base app')).toBeInTheDocument();
    expect(screen.getByText(/Preview stays on testnet/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('deploy-submit'));

    await screen.findByTestId('base-launch-checklist');
    expect(screen.getByTestId('deploy-ready')).toHaveTextContent(/The steps below make it discoverable/);
    expect(screen.getByTestId('launch-url')).toHaveAttribute('href', URL);
    expect((screen.getByTestId('listing-name') as HTMLInputElement).value).toBe('Tip Jar');
    expect(screen.queryByTestId('listing-og')).not.toBeInTheDocument();
    await screen.findByTestId('builder-code-unset');
    await screen.findByTestId('farcaster-step');
    // The old one-button hand-off is gone with the checklist in place.
    expect(screen.queryByText('Continue on Base.dev')).not.toBeInTheDocument();
  });

  it('keeps the plain ready state for a non-Base deployment', async () => {
    mocks.fetch
      .mockResolvedValueOnce(ACCEPTED('cb-2'))
      .mockResolvedValueOnce(jsonResponse({ deployId: 'cb-2', url: 'https://site.codebase.guru', status: 'ready' }));
    renderModal();
    fireEvent.click(screen.getByTestId('deploy-submit'));
    await screen.findByTestId('deploy-visit');
    expect(screen.getByTestId('deploy-ready')).toHaveTextContent('Your project is live on Codebase.');
    expect(screen.queryByTestId('base-launch-checklist')).not.toBeInTheDocument();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch.mock.calls[1]?.[0]).toBe('https://api.test/api/deploy/codebase/cb-2');
  });

  it('lists the failed launch checks when the publish is refused', async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse({
      error: 'This build is not ready to publish. Fix the failed launch checks and rebuild.',
      checklist: { checks: [{ name: 'No secrets in client code', status: 'fail', detail: 'Secret material in client code' }, { name: 'Mobile ready', status: 'warn', detail: 'ignored' }] },
    }, 400));
    renderModal({ baseApp: true });
    fireEvent.click(screen.getByTestId('deploy-submit'));
    await screen.findByText('Deploy failed');
    expect(screen.getByText(/not ready to publish/)).toBeInTheDocument();
    expect(screen.getByText('No secrets in client code: Secret material in client code')).toBeInTheDocument();
    expect(screen.queryByText(/Mobile ready/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('base-launch-checklist')).not.toBeInTheDocument();
  });

  it('shows progress while the publish builds, then the build failure from the poll', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mocks.fetch
        .mockResolvedValueOnce(ACCEPTED('cb-3'))
        .mockResolvedValueOnce(jsonResponse({ deployId: 'cb-3', provider: 'codebase', status: 'building', url: null }))
        .mockResolvedValueOnce(jsonResponse({
          deployId: 'cb-3', provider: 'codebase', status: 'error', code: 'BUILD_FAILED',
          message: 'The production build failed: src/App.tsx: Cannot find name foo',
          error: 'The production build failed: src/App.tsx: Cannot find name foo',
          buildError: 'src/App.tsx(3,1): error TS2304: Cannot find name foo',
        }));
      renderModal();
      fireEvent.click(screen.getByTestId('deploy-submit'));

      await screen.findByTestId('deploy-progress');
      expect(screen.getByTestId('deploy-elapsed')).toHaveTextContent(/Building a fresh production build/);
      await act(async () => { await vi.advanceTimersByTimeAsync(3500); });

      await screen.findByText('Deploy failed');
      expect(screen.getByText('The production build failed: src/App.tsx: Cannot find name foo', { selector: 'div' })).toBeInTheDocument();
      expect(screen.getByText('src/App.tsx(3,1): error TS2304: Cannot find name foo')).toBeInTheDocument();
      expect(mocks.fetch).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rides out a transient poll failure', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mocks.fetch
        .mockResolvedValueOnce(ACCEPTED('cb-4'))
        .mockResolvedValueOnce(jsonResponse({ error: 'Bad gateway' }, 502))
        .mockResolvedValueOnce(jsonResponse({ deployId: 'cb-4', status: 'ready', url: 'https://p1.codebase.guru' }));
      renderModal();
      fireEvent.click(screen.getByTestId('deploy-submit'));
      await screen.findByTestId('deploy-progress');
      await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
      await screen.findByTestId('deploy-visit');
      expect(screen.queryByText('Deploy failed')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports an interrupted publish', async () => {
    mocks.fetch
      .mockResolvedValueOnce(ACCEPTED('cb-5'))
      .mockResolvedValueOnce(jsonResponse({ deployId: 'cb-5', status: 'error', code: 'interrupted', message: 'The publish stopped before it finished. Publish again.' }));
    renderModal();
    fireEvent.click(screen.getByTestId('deploy-submit'));
    await screen.findByText('Deploy failed');
    expect(screen.getByText('The publish stopped before it finished. Publish again.')).toBeInTheDocument();
    expect(screen.getByText('Try again')).toBeInTheDocument();
  });
});
