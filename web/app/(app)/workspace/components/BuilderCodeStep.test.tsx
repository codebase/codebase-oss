// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock('../utils', () => ({ getBackendHttpBase: () => 'https://api.test' }));
vi.mock('@/lib/backendAuth', () => ({ getBackendAuthToken: async () => 'tok' }));

import { BUILDER_CODE_RE, BuilderCodeStep } from './BuilderCodeStep';

const ENDPOINT = 'https://api.test/api/deploy/codebase/p1/builder-code';
const BUILDER = { builderCode: null, platformCode: false, appliesOnNextPublish: true, getCodeUrl: 'https://base.dev' };

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

/** GET answers `status`; writes go through `onWrite`, which returns a response or null for "unexpected". */
function backend({ builder = BUILDER, onWrite }: { builder?: unknown; onWrite?: (method: string, url: string, body: unknown) => unknown } = {}) {
  mocks.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET') return jsonResponse(builder);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    return onWrite?.(method, url, body) ?? jsonResponse({ error: `unexpected ${method} ${url}` }, 500);
  });
}

function renderChecklist() {
  return render(
    <MantineProvider env="test">
      <BuilderCodeStep projectId="p1" />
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

describe('BUILDER_CODE_RE', () => {
  it('matches the backend rule: bc_ plus at least six letters or digits', () => {
    expect(BUILDER_CODE_RE.source).toBe('^bc_[A-Za-z0-9]{6,}$');
    expect(BUILDER_CODE_RE.test('bc_a1B2c3')).toBe(true);
    expect(BUILDER_CODE_RE.test('bc_a1B2c')).toBe(false);
  });
});

describe('BuilderCodeStep', () => {
  it('without a stored code: validates locally, saves through PUT and says it ships at the next publish', async () => {
    const onWrite = vi.fn((method: string, _url: string, body: unknown) => (
      method === 'PUT' ? jsonResponse({ ...BUILDER, builderCode: (body as { builderCode?: string }).builderCode }) : null
    ));
    backend({ onWrite });
    renderChecklist();
    await screen.findByTestId('builder-code-unset');
    expect(screen.getByText(/credits the activity to you\./)).toBeInTheDocument();
    expect(screen.getByTestId('builder-code-get')).toHaveAttribute('href', 'https://base.dev');

    fireEvent.change(screen.getByTestId('builder-code-input'), { target: { value: 'bc_short' } });
    fireEvent.click(screen.getByTestId('builder-code-save'));
    expect(await screen.findByTestId('builder-code-error')).toHaveTextContent(/six letters or digits/);
    expect(onWrite).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('builder-code-input'), { target: { value: ' bc_Abc123 ' } });
    fireEvent.click(screen.getByTestId('builder-code-save'));
    await waitFor(() => expect(screen.getByTestId('builder-code-set')).toHaveTextContent('bc_Abc123'));
    expect(onWrite).toHaveBeenCalledWith('PUT', ENDPOINT, { builderCode: 'bc_Abc123' });
    expect(screen.getByTestId('builder-code-next-publish')).toHaveTextContent(/Publish again/);
    expect(screen.queryByTestId('builder-code-error')).not.toBeInTheDocument();
  });

  it('with a stored code: shows it, mentions the platform code when one exists, and removes through DELETE', async () => {
    const onWrite = vi.fn((method: string) => (method === 'DELETE' ? jsonResponse({ ...BUILDER, platformCode: true }) : null));
    backend({ builder: { ...BUILDER, builderCode: 'bc_owner01', platformCode: true }, onWrite });
    renderChecklist();
    expect(await screen.findByTestId('builder-code-set')).toHaveTextContent('bc_owner01');
    expect(screen.getByText(/alongside the Codebase platform code/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('builder-code-remove'));
    await screen.findByTestId('builder-code-unset');
    expect(onWrite).toHaveBeenCalledWith('DELETE', ENDPOINT, undefined);
  });

  it('surfaces the backend reason when the code is refused server-side', async () => {
    backend({ onWrite: (method) => (method === 'PUT' ? jsonResponse({ error: 'A builder code is bc_ followed by at least six letters or digits, for example bc_a1b2c3d4.' }, 400) : null) });
    renderChecklist();
    await screen.findByTestId('builder-code-unset');
    fireEvent.change(screen.getByTestId('builder-code-input'), { target: { value: 'bc_abc123' } });
    fireEvent.click(screen.getByTestId('builder-code-save'));
    expect(await screen.findByTestId('builder-code-error')).toHaveTextContent(/bc_a1b2c3d4/);
    expect(screen.getByTestId('builder-code-unset')).toBeInTheDocument();
  });
});
