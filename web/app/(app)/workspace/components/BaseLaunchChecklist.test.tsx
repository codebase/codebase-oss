// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseListing } from '@/lib/baseLaunch';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), writeText: vi.fn() }));

vi.mock('../utils', () => ({ getBackendHttpBase: () => 'https://api.test' }));
vi.mock('@/lib/backendAuth', () => ({ getBackendAuthToken: async () => 'tok' }));

import { BaseLaunchChecklist } from './BaseLaunchChecklist';

const URL = 'https://p1.codebase.guru';
const LISTING: BaseListing = {
  name: 'Tip Jar',
  tagline: 'Pay on Base',
  description: 'A tip page for my music with a thank-you message.',
  category: 'finance',
  primaryUrl: URL,
  iconUrl: `${URL}/farcaster-icon.png`,
  ogImageUrl: 'https://cdn.example/og/p1/card-cb-1.png',
  baseDevUrl: 'https://base.dev',
  limits: { name: 32, tagline: 30, description: 170 },
};
const FARCASTER = {
  domain: 'p1.codebase.guru',
  manifestUrl: `${URL}/.well-known/farcaster.json`,
  signTool: 'https://farcaster.xyz/~/developers/mini-apps/manifest',
  signed: false,
  fid: null,
  live: true,
};
const BUILDER = { builderCode: null, platformCode: false, appliesOnNextPublish: true, getCodeUrl: 'https://base.dev' };

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

/** Route the two GETs the checklist makes by URL, with per-test overrides for the writes. */
function backend({ builder = BUILDER, farcaster = FARCASTER, onWrite }: { builder?: unknown; farcaster?: unknown; onWrite?: (method: string, url: string, body: unknown) => unknown } = {}) {
  mocks.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET') {
      if (url.endsWith('/builder-code')) return jsonResponse(builder);
      if (url.endsWith('/farcaster')) return jsonResponse(farcaster);
    }
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const result = onWrite?.(method, url, body);
    return result ?? jsonResponse({ error: `unexpected ${method} ${url}` }, 500);
  });
}

function renderChecklist(listing: BaseListing | null = LISTING) {
  return render(
    <MantineProvider env="test">
      <BaseLaunchChecklist projectId="p1" url={URL} listing={listing} />
    </MantineProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mocks.writeText } });
  mocks.fetch.mockReset();
  mocks.writeText.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BaseLaunchChecklist after a fresh publish', () => {
  it('shows the live URL with a QR code and copies it', async () => {
    backend();
    renderChecklist();
    expect(screen.getByTestId('launch-url')).toHaveAttribute('href', URL);
    const qr = screen.getByTestId('launch-qr');
    expect(qr).toHaveAttribute('aria-label', `QR code for ${URL}`);
    // Version 2 (25 modules) plus a 2-module quiet zone, drawn as one path.
    expect(qr).toHaveAttribute('viewBox', '0 0 29 29');
    expect(qr.querySelector('path')?.getAttribute('d')).toMatch(/^M2 2h1v1h-1z/);

    fireEvent.click(screen.getByTestId('launch-copy-url'));
    await waitFor(() => expect(mocks.writeText).toHaveBeenCalledWith(URL));
    await screen.findByTestId('builder-code-step');
  });

  it('pre-fills every Base.dev field within its limit, copies each one, and explains why registration matters', async () => {
    backend();
    renderChecklist();
    await screen.findByTestId('builder-code-step');

    const field = (id: string) => screen.getByTestId(id) as HTMLInputElement;
    expect(field('listing-name').value).toBe('Tip Jar');
    expect(screen.getByText('Name (7/32)')).toBeInTheDocument();
    expect(field('listing-tagline').value).toBe('Pay on Base');
    expect(screen.getByText('Tagline (11/30)')).toBeInTheDocument();
    expect(field('listing-description').value).toBe(LISTING.description);
    expect(screen.getByText(`Description (${LISTING.description.length}/170)`)).toBeInTheDocument();
    expect(field('listing-category').value).toBe('finance');
    expect(field('listing-url').value).toBe(URL);
    expect(field('listing-icon').value).toBe(`${URL}/farcaster-icon.png`);
    expect(field('listing-og').value).toBe(LISTING.ogImageUrl);
    expect(screen.getByTestId('launch-base-dev')).toHaveAttribute('href', 'https://base.dev');
    expect(screen.getByText(/makes it discoverable in the Base App and earns Base builder rewards/)).toBeInTheDocument();
    // Truthful copy: the form is the owner's step.
    expect(screen.queryByText(/listed automatically/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/token/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('listing-description-copy'));
    await waitFor(() => expect(mocks.writeText).toHaveBeenCalledWith(LISTING.description));
  });

  it('falls back honestly when the publish produced no listing', async () => {
    backend();
    renderChecklist(null);
    await screen.findByTestId('builder-code-step');
    expect(screen.getByTestId('launch-listing-missing')).toHaveTextContent(/publish again/);
    expect(screen.queryByTestId('launch-listing')).not.toBeInTheDocument();
    expect(screen.getByTestId('launch-base-dev')).toHaveAttribute('href', 'https://base.dev');
    // Share text still works from the project id.
    expect((screen.getByTestId('share-text') as HTMLInputElement).value).toBe('p1 is live on Base.');
  });

  it('prefills a Farcaster cast with the URL as embed and an X post with the URL', async () => {
    backend();
    renderChecklist();
    await screen.findByTestId('builder-code-step');
    const text = 'Tip Jar is live on Base. Pay on Base.';
    expect((screen.getByTestId('share-text') as HTMLInputElement).value).toBe(text);
    const cast = new window.URL(screen.getByTestId('share-farcaster').getAttribute('href')!);
    expect(cast.origin + cast.pathname).toBe('https://farcaster.xyz/~/compose');
    expect(cast.searchParams.get('text')).toBe(text);
    expect(cast.searchParams.get('embeds[]')).toBe(URL);
    const post = new window.URL(screen.getByTestId('share-x').getAttribute('href')!);
    expect(post.origin + post.pathname).toBe('https://x.com/intent/tweet');
    expect(post.searchParams.get('text')).toBe(text);
    expect(post.searchParams.get('url')).toBe(URL);
  });
});

describe('Farcaster step inside the checklist', () => {
  it('reports an unsigned manifest and, when the association is stored, the signing fid', async () => {
    backend();
    renderChecklist();
    const step = await screen.findByTestId('farcaster-step');
    expect(within(step).getByText('Unsigned')).toBeInTheDocument();
    cleanup();

    backend({ farcaster: { ...FARCASTER, signed: true, fid: 42 } });
    renderChecklist();
    expect(await screen.findByTestId('farcaster-signed')).toHaveTextContent('Signed by fid 42');
    expect(screen.getByTestId('farcaster-remove')).toBeInTheDocument();
  });
});
