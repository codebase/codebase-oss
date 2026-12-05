// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock('../utils', () => ({ getBackendHttpBase: () => 'https://api.test' }));
vi.mock('@/lib/backendAuth', () => ({ getBackendAuthToken: async () => 'tok' }));

import { FarcasterManifestStep, parseAccountAssociationPaste } from './FarcasterManifestStep';

const STATUS = {
  domain: 'p1.codebase.guru',
  manifestUrl: 'https://p1.codebase.guru/.well-known/farcaster.json',
  signTool: 'https://farcaster.xyz/~/developers/mini-apps/manifest',
  signed: false,
  fid: null,
  live: true,
};
const ASSOCIATION = { header: 'aGVhZGVy', payload: 'cGF5bG9hZA', signature: 'c2ln' };

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

function renderStep() {
  return render(
    <MantineProvider env="test">
      <FarcasterManifestStep projectId="p1" />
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

describe('parseAccountAssociationPaste', () => {
  it('accepts the bare object, the accountAssociation wrapper and a whole manifest; rejects anything else', () => {
    expect(parseAccountAssociationPaste(JSON.stringify(ASSOCIATION))).toEqual(ASSOCIATION);
    expect(parseAccountAssociationPaste(JSON.stringify({ accountAssociation: ASSOCIATION }))).toEqual(ASSOCIATION);
    expect(parseAccountAssociationPaste(JSON.stringify({ accountAssociation: ASSOCIATION, miniapp: { name: 'x' } }))).toEqual(ASSOCIATION);
    expect(parseAccountAssociationPaste('{"header":"h"}')).toBeNull();
    expect(parseAccountAssociationPaste('not json')).toBeNull();
  });
});

describe('FarcasterManifestStep', () => {
  it('explains the signing step, links the manifest tool and saves a pasted association to the backend', async () => {
    mocks.fetch
      .mockResolvedValueOnce(jsonResponse(STATUS))
      .mockResolvedValueOnce(jsonResponse({ ...STATUS, signed: true, fid: 42, republished: true }));
    renderStep();

    await screen.findByTestId('farcaster-step');
    expect(screen.getByText(/signed with/i)).toBeInTheDocument();
    expect(screen.getByText('p1.codebase.guru')).toBeInTheDocument();
    expect(screen.getByTestId('farcaster-sign-tool').closest('a')).toHaveAttribute('href', STATUS.signTool);
    expect(screen.getByTestId('farcaster-manifest-url')).toHaveAttribute('href', STATUS.manifestUrl);
    expect(mocks.fetch.mock.calls[0]?.[0]).toBe('https://api.test/api/deploy/codebase/p1/farcaster');
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer tok' } });

    fireEvent.change(screen.getByTestId('farcaster-paste'), { target: { value: JSON.stringify({ accountAssociation: ASSOCIATION }) } });
    fireEvent.click(screen.getByTestId('farcaster-save'));

    await waitFor(() => expect(screen.getByTestId('farcaster-signed')).toHaveTextContent('Signed by fid 42'));
    const put = mocks.fetch.mock.calls[1]?.[1];
    expect(put.method).toBe('PUT');
    expect(JSON.parse(put.body)).toEqual({ accountAssociation: ASSOCIATION });
    expect(screen.getByTestId('farcaster-remove')).toBeInTheDocument();
  });

  it('shows the backend reason when the association is for another domain and never claims it is signed', async () => {
    mocks.fetch
      .mockResolvedValueOnce(jsonResponse(STATUS))
      .mockResolvedValueOnce(jsonResponse({ error: 'payload.domain is "evil.example" but this site is served from "p1.codebase.guru".' }, 400));
    renderStep();
    await screen.findByTestId('farcaster-step');

    fireEvent.change(screen.getByTestId('farcaster-paste'), { target: { value: JSON.stringify(ASSOCIATION) } });
    fireEvent.click(screen.getByTestId('farcaster-save'));

    await screen.findByTestId('farcaster-error');
    expect(screen.getByTestId('farcaster-error')).toHaveTextContent(/evil\.example/);
    expect(screen.queryByTestId('farcaster-signed')).not.toBeInTheDocument();
  });

  it('refuses a paste that is not an association before calling the backend', async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse(STATUS));
    renderStep();
    await screen.findByTestId('farcaster-step');

    fireEvent.change(screen.getByTestId('farcaster-paste'), { target: { value: '{"header":"only"}' } });
    fireEvent.click(screen.getByTestId('farcaster-save'));

    await screen.findByTestId('farcaster-error');
    expect(screen.getByTestId('farcaster-error')).toHaveTextContent(/header, payload and signature/);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('removes a stored signature through DELETE', async () => {
    mocks.fetch
      .mockResolvedValueOnce(jsonResponse({ ...STATUS, signed: true, fid: 7 }))
      .mockResolvedValueOnce(jsonResponse(STATUS));
    renderStep();
    await screen.findByTestId('farcaster-signed');

    fireEvent.click(screen.getByTestId('farcaster-remove'));

    await waitFor(() => expect(screen.queryByTestId('farcaster-signed')).not.toBeInTheDocument());
    expect(mocks.fetch.mock.calls[1]?.[1]?.method).toBe('DELETE');
  });
});
