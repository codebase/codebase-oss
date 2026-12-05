/* @vitest-environment jsdom */

import { ReactNode } from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConvexClientProvider,
  convexAuthRetryDelayMs,
  getSharedConvexClient,
  useConvexAuthFromNextAuth,
  useConvexAvailability,
} from './ConvexClientProvider';

let mockPathname = '/';
let mockSessionStatus: 'loading' | 'authenticated' | 'unauthenticated' = 'unauthenticated';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: mockSessionStatus, data: null }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

vi.mock('convex/react', () => ({
  ConvexProvider: ({ children }: { children: ReactNode }) => (
    <div data-testid="convex-provider">{children}</div>
  ),
  ConvexProviderWithAuth: ({ children }: { children: ReactNode }) => (
    <div data-testid="convex-provider">{children}</div>
  ),
  ConvexReactClient: class MockConvexReactClient {
    closed = false;
    constructor(public url: string) {}
    async close() { this.closed = true; }
  },
}));

function AvailabilityProbe() {
  const { available, required } = useConvexAvailability();
  return <div data-testid="availability">{`${available}:${required}`}</div>;
}

describe('ConvexClientProvider', () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_CONVEX_URL;
    mockPathname = '/';
  });

  it('lets workspace routes render a local fallback when Convex is missing', () => {
    mockPathname = '/workspace/123';

    render(
      <ConvexClientProvider>
        <AvailabilityProbe />
      </ConvexClientProvider>,
    );

    expect(screen.getByTestId('availability').textContent).toBe('false:true');
  });

  it('still renders non-Convex routes without the provider client', () => {
    mockPathname = '/';

    render(
      <ConvexClientProvider>
        <AvailabilityProbe />
      </ConvexClientProvider>,
    );

    expect(screen.getByTestId('availability').textContent).toBe('false:false');
  });

  it('keeps throwing on other Convex-backed routes when the env var is missing', () => {
    mockPathname = '/settings/profile';

    expect(() =>
      render(
        <ConvexClientProvider>
          <AvailabilityProbe />
        </ConvexClientProvider>,
      ),
    ).toThrow(/NEXT_PUBLIC_CONVEX_URL is not configured/);
  });

  it('wraps workspace routes with the real Convex provider when configured', () => {
    mockPathname = '/workspace/123';
    process.env.NEXT_PUBLIC_CONVEX_URL = 'http://127.0.0.1:3232';

    render(
      <ConvexClientProvider>
        <AvailabilityProbe />
      </ConvexClientProvider>,
    );

    expect(screen.getByTestId('convex-provider')).toBeTruthy();
    expect(screen.getByTestId('availability').textContent).toBe('true:true');
  });
});

describe('getSharedConvexClient', () => {
  it('keeps one client per tab across route changes', () => {
    const a = getSharedConvexClient('http://convex.test/a');
    expect(getSharedConvexClient('http://convex.test/a')).toBe(a);
  });

  it('closes the previous client when the URL changes', () => {
    const a = getSharedConvexClient('http://convex.test/one') as unknown as { closed: boolean };
    const b = getSharedConvexClient('http://convex.test/two');
    expect(b).not.toBe(a);
    expect(a.closed).toBe(true);
  });
});

describe('useConvexAuthFromNextAuth', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    mockSessionStatus = 'unauthenticated';
  });

  function stubTokenResponses(tokens: Array<string | null>) {
    const fetchMock = vi.fn(async () => {
      const token = tokens.length > 1 ? tokens.shift()! : tokens[0]!;
      return new Response(JSON.stringify({ token, expiresAt: Date.now() + 3_600_000 }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('backs off between retries and stops after the cap', () => {
    expect(convexAuthRetryDelayMs(0)).toBe(500);
    expect(convexAuthRetryDelayMs(3)).toBe(4_000);
    expect(convexAuthRetryDelayMs(5)).toBeNull();
  });

  it('re-resolves auth when the NextAuth session signs in after mount', async () => {
    const fetchMock = stubTokenResponses([null, 'tok']);
    mockSessionStatus = 'unauthenticated';
    const { result, rerender } = renderHook(() => useConvexAuthFromNextAuth());
    await act(async () => {});
    expect(result.current.isAuthenticated).toBe(false);

    mockSessionStatus = 'authenticated';
    rerender();
    await act(async () => {});
    expect(result.current.isAuthenticated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a failed token mint for a signed-in user instead of settling anonymous', async () => {
    vi.useFakeTimers();
    const fetchMock = stubTokenResponses([null, null, 'tok']);
    mockSessionStatus = 'authenticated';
    const { result } = renderHook(() => useConvexAuthFromNextAuth());
    await act(async () => {});
    expect(result.current.isLoading).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.isLoading).toBe(false);
  });
});
