// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  params: new URLSearchParams(),
  status: 'authenticated' as 'loading' | 'authenticated' | 'unauthenticated',
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace }),
  useSearchParams: () => nav.params,
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: nav.status }) }));
vi.mock('@/lib/backend', () => ({ getBackendHttpBase: () => 'https://api.test' }));

import ActivatePage from './page';

const renderPage = () => render(<MantineProvider><ActivatePage /></MantineProvider>);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const deviceResponse = (user_code: string, client_name: string) => ({
  ok: true,
  status: 200,
  json: async () => ({ user_code, client_name, scopes: ['projects'], status: 'pending', expired: false }),
});

describe('/activate', () => {
  beforeEach(() => {
    nav.replace.mockReset();
    nav.params = new URLSearchParams();
    nav.status = 'authenticated';
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('sends signed-out users to login with a same-origin path, not an absolute URL', () => {
    nav.status = 'unauthenticated';
    window.history.replaceState({}, '', '/activate?user_code=ABCD-EFGH');
    renderPage();
    expect(nav.replace).toHaveBeenCalledWith(`/login?redirect=${encodeURIComponent('/activate?user_code=ABCD-EFGH')}`);
  });

  it('looks up a prefilled code once, so a manual lookup cannot be overtaken by it', async () => {
    nav.params = new URLSearchParams('user_code=AAAA-AAAA');
    const manual = deferred<ReturnType<typeof deviceResponse>>();
    const refired = deferred<ReturnType<typeof deviceResponse>>();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) })
      .mockImplementationOnce(() => manual.promise)
      .mockImplementationOnce(() => refired.promise);
    vi.stubGlobal('fetch', fetchMock);

    renderPage();
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('That code was not found. Check it and try again.')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('XXXX-XXXX'), { target: { value: 'BBBB-BBBB' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue' })); });
    // Clearing the error must not re-fire the prefilled lookup.
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => { manual.resolve(deviceResponse('BBBB-BBBB', 'Manual CLI')); });
    await act(async () => { refired.resolve(deviceResponse('AAAA-AAAA', 'Stale CLI')); });
    expect(screen.getByText('Manual CLI')).toBeInTheDocument();
    expect(screen.queryByText('Stale CLI')).not.toBeInTheDocument();
  });
});
