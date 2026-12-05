// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockContext } from './wsHandlers/__test__/mockContext';

const mocks = vi.hoisted(() => ({ token: vi.fn() }));
vi.mock('@/lib/backendAuth', () => ({
  getBackendAuthToken: mocks.token,
  buildBackendBearerSubprotocol: (token: string | null) => token ? `bearer.${token}` : undefined,
  readAnonUserId: () => 'anon_12345678',
}));
vi.mock('../utils', () => ({
  getWebSocketUrl: async () => 'wss://example.test/ws',
  getBackendHttpBase: () => 'https://example.test',
  isAnonymousUser: (id: string) => id.startsWith('anon_'),
  getStoredAnonId: () => localStorage.getItem('codebase_anon_id'),
  safeUUID: () => 'new-session',
}));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn(), update: vi.fn() } }));

import { useWebSocket } from './useWebSocket';
import { handleProjectCreated } from './wsHandlers/fileHandlers';

describe('workspace connection identity', () => {
  const sockets: { url: string; protocol?: string; readyState: number; close: ReturnType<typeof vi.fn> }[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/');
    localStorage.clear();
    sockets.length = 0;
    mocks.token.mockReset().mockResolvedValue('signed-token');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ success: false }) }));
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 0;
      close = vi.fn();
      constructor(public url: string, public protocol?: string) { sockets.push(this); }
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('does not connect until the user identity has finished hydrating', async () => {
    // The browser built anonymously before signing in; the signed-in
    // connection presents that id so the project follows the user (B2).
    localStorage.setItem('codebase_anon_id', 'anon_12345678');
    const ctx = createMockContext({ userId: 'anon_12345678' });
    const view = renderHook(({ ready, userId }) => useWebSocket({ ...ctx, identityReady: ready, userId }), {
      initialProps: { ready: false, userId: 'anon_12345678' },
    });
    await act(async () => {});
    expect(sockets).toHaveLength(0);
    view.rerender({ ready: true, userId: 'user@example.com' });
    await act(async () => {});
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.url).toContain('userId=user%40example.com');
    expect(sockets[0]?.url).toContain('claimAnon=anon_12345678');
    expect(sockets[0]?.protocol).toBe('bearer.signed-token');
    view.unmount();
  });

  it('retries a missing signed-in token without silently building as anonymous', async () => {
    mocks.token.mockResolvedValueOnce(null).mockResolvedValue('signed-token');
    const view = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'user@example.com', identityReady: true }));
    await act(async () => {});
    expect(sockets).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.url).not.toContain('anon_');
    view.unmount();
  });

  it('does not create a socket if unmounted during token retrieval', async () => {
    let resolveToken!: (token: string) => void;
    mocks.token.mockImplementation(() => new Promise<string>((resolve) => { resolveToken = resolve; }));
    const view = renderHook(() => useWebSocket({ ...createMockContext(), identityReady: true }));
    await act(async () => {});
    view.unmount();
    await act(async () => { resolveToken('signed-token'); });
    expect(sockets).toHaveLength(0);
  });

  it('shares one in-flight connection when reconnect is requested during token retrieval', async () => {
    let resolveToken!: (token: string) => void;
    mocks.token.mockImplementation(() => new Promise<string>((resolve) => { resolveToken = resolve; }));
    const view = renderHook(() => useWebSocket({ ...createMockContext(), identityReady: true }));
    await act(async () => {});
    await act(async () => { view.result.current.reconnectWs(); });
    expect(mocks.token).toHaveBeenCalledTimes(1);
    await act(async () => { resolveToken('signed-token'); });
    expect(sockets).toHaveLength(1);
    view.unmount();
  });

  it('still permits an explicitly settled anonymous session', async () => {
    // A cached token from a previous signed-in session must not be reused.
    mocks.token.mockResolvedValue('old-signed-token');
    const view = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'anon_12345678', identityReady: true }));
    await act(async () => {});
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.url).toContain('userId=anon_12345678');
    expect(sockets[0]?.url).not.toContain('claimAnon=');
    expect(sockets[0]?.protocol).toBeUndefined();
    expect(mocks.token).not.toHaveBeenCalled();
    view.unmount();
  });

  it('waits for the signed-in token before resolving an existing project session', async () => {
    window.history.replaceState({}, '', '/workspace/existing-project');
    mocks.token.mockResolvedValueOnce(null).mockResolvedValue('signed-token');
    const lookup = vi.fn().mockResolvedValue({ json: async () => ({ success: true, sessionId: 'existing-session' }) });
    vi.stubGlobal('fetch', lookup);
    const view = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'user@example.com', identityReady: true }));
    await act(async () => {});
    expect(lookup).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(lookup).toHaveBeenCalledWith('https://example.test/project/existing-project/session', {
      headers: { Authorization: 'Bearer signed-token' },
      signal: expect.any(AbortSignal),
    });
    expect(sockets).toHaveLength(1);
    expect(new URL(sockets[0]!.url).searchParams.get('session')).toBe('existing-session');
    view.unmount();
  });

  it('does not look up a session for a workspace the server just minted', async () => {
    // GUI audit 2026-09-30: every fresh /workspace load logged a 404 for
    // GET /project/<new-uuid>/session before the project existed.
    window.history.replaceState({}, '', '/workspace/fresh-project?new=1&create=draft-1');
    const lookup = vi.fn();
    vi.stubGlobal('fetch', lookup);
    const first = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'user@example.com', identityReady: true }));
    await act(async () => {});
    expect(lookup).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
    expect(new URL(sockets[0]!.url).searchParams.get('session')).toBe('new-session');
    // The marker is consumed; handoff params stay for the page.
    expect(window.location.pathname + window.location.search).toBe('/workspace/fresh-project?create=draft-1');
    first.unmount();

    // A remount of the same route (StrictMode, provider remount) stays quiet too.
    const second = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'user@example.com', identityReady: true }));
    await act(async () => {});
    expect(lookup).not.toHaveBeenCalled();
    second.unmount();
  });

  it('ignores a project lookup that finishes after the workspace unmounts', async () => {
    window.history.replaceState({}, '', '/workspace/existing-project');
    let resolveLookup!: (value: unknown) => void;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise((resolve) => { resolveLookup = resolve; })));
    const view = renderHook(() => useWebSocket({ ...createMockContext(), identityReady: true }));
    await act(async () => {});
    view.unmount();
    await act(async () => { resolveLookup({ json: async () => ({ success: true, sessionId: 'old-session' }) }); });
    expect(sockets).toHaveLength(0);
    expect(localStorage.getItem('codebase_sessionId')).toBeNull();
    expect(localStorage.getItem('codebase_projectSession_existing-project')).toBeNull();
  });

  it('reconnects the created project to the same build when HTTP lookup is unavailable', async () => {
    const uuid = '00000000-0000-4000-8000-000000000003';
    const created = createMockContext({
      sessionIdRef: { current: 'original-build-session' },
      navigateToWorkspace: () => window.history.replaceState({}, '', `/workspace/${uuid}`),
    });
    handleProjectCreated({ projectId: '00000000', projectUuid: uuid }, created);
    const view = renderHook(() => useWebSocket({ ...createMockContext(), identityReady: true }));
    await act(async () => {});
    expect(sockets).toHaveLength(1);
    expect(new URL(sockets[0]!.url).searchParams.get('session')).toBe('original-build-session');
    view.unmount();
  });
});

describe('workspace connection refusals', () => {
  type FakeSocket = { url: string; readyState: number; close: ReturnType<typeof vi.fn>; onclose?: (evt: unknown) => void };
  const sockets: FakeSocket[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/');
    localStorage.clear();
    sockets.length = 0;
    mocks.token.mockReset().mockResolvedValue('signed-token');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ success: false }) }));
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 0;
      close = vi.fn();
      onclose?: (evt: unknown) => void;
      constructor(public url: string) { sockets.push(this); }
    });
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const closeWith = async (code: number) => {
    await act(async () => { sockets.at(-1)!.onclose?.({ code, reason: '', wasClean: true }); });
  };

  it('stops reconnecting and asks for sign-in when the anonymous identity is refused', async () => {
    const ctx = createMockContext({ userId: 'anon_12345678' });
    const view = renderHook(() => useWebSocket({ ...ctx, identityReady: true }));
    await act(async () => {});
    expect(sockets).toHaveLength(1);

    await closeWith(4403);
    expect(ctx.setShowAuthModal).toHaveBeenCalledWith(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(sockets).toHaveLength(1);

    // Waking the tab does not restart the loop either.
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(sockets).toHaveLength(1);
    view.unmount();
  });

  it('backs off from 5s when there are too many connections from this address', async () => {
    const view = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'anon_12345678', identityReady: true }));
    await act(async () => {});
    expect(sockets).toHaveLength(1);

    await closeWith(4429);
    expect(view.result.current.connected).toBe(false);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_900); });
    expect(sockets).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(sockets).toHaveLength(2);

    await closeWith(4429);
    await act(async () => { await vi.advanceTimersByTimeAsync(9_900); });
    expect(sockets).toHaveLength(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(sockets).toHaveLength(3);
    view.unmount();
  });
});

describe('workspace message handling', () => {
  type FakeSocket = {
    url: string;
    readyState: number;
    close: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    onopen?: () => void;
    onmessage?: (evt: { data: string }) => void;
  };
  const sockets: FakeSocket[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/');
    localStorage.clear();
    sockets.length = 0;
    mocks.token.mockReset().mockResolvedValue('signed-token');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ success: false }) }));
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 0;
      close = vi.fn();
      send = vi.fn();
      constructor(public url: string) { sockets.push(this as unknown as FakeSocket); }
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('dispatches socket messages with the latest render context, not the one captured at connect', async () => {
    const firstAddLog = vi.fn();
    const latestAddLog = vi.fn();
    const base = createMockContext({ userId: 'anon_12345678' });
    const view = renderHook(({ addLog }) => useWebSocket({ ...base, addLog, identityReady: true }), {
      initialProps: { addLog: firstAddLog },
    });
    await act(async () => {});
    expect(sockets).toHaveLength(1);
    const socket = sockets[0]!;
    await act(async () => { socket.readyState = 1; socket.onopen?.(); });

    view.rerender({ addLog: latestAddLog });
    await act(async () => {
      socket.onmessage?.({ data: JSON.stringify({ type: 'security-critical', message: 'x', file: 'a.ts', line: 1, rule: 'r' }) });
    });
    expect(latestAddLog).toHaveBeenCalledWith('security-critical', 'SECURITY: x', 'a.ts:1 [r]');
    expect(firstAddLog).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('workspace reconnect backoff', () => {
  type FakeSocket = {
    url: string;
    readyState: number;
    close: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    onopen?: () => void;
    onclose?: (evt: unknown) => void;
  };
  const sockets: FakeSocket[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/');
    localStorage.clear();
    sockets.length = 0;
    mocks.token.mockReset().mockResolvedValue('signed-token');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ success: false }) }));
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 0;
      close = vi.fn();
      send = vi.fn();
      constructor(public url: string) { sockets.push(this as unknown as FakeSocket); }
    });
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const open = async () => {
    const socket = sockets.at(-1)!;
    await act(async () => { socket.readyState = 1; socket.onopen?.(); });
  };
  const drop = async () => {
    const socket = sockets.at(-1)!;
    await act(async () => { socket.readyState = 3; socket.onclose?.({ code: 1006, reason: '', wasClean: false }); });
  };

  it('keeps backing off when a server accepts and immediately drops the connection', async () => {
    const view = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'anon_12345678', identityReady: true }));
    await act(async () => {});
    await open();
    await drop();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(sockets).toHaveLength(2);

    // Opens, then drops again before it has been stable: the next wait grows.
    await open();
    await drop();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(sockets).toHaveLength(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(sockets).toHaveLength(3);
    view.unmount();
  });

  it('resets the backoff once a connection has been stable', async () => {
    const view = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'anon_12345678', identityReady: true }));
    await act(async () => {});
    await open();
    await drop();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    await open();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await drop();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(sockets).toHaveLength(3);
    view.unmount();
  });

  it('does not reset the backoff on an automatic reconnect trigger', async () => {
    const view = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'anon_12345678', identityReady: true }));
    await act(async () => {});
    await drop();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    await drop();
    // Two failures deep; the tab wakes and reconnects at once.
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(sockets).toHaveLength(3);
    await drop();
    // Third consecutive failure waits 8s, not the reset 2s.
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(sockets).toHaveLength(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(sockets).toHaveLength(4);
    view.unmount();
  });
});

describe('workspace share token', () => {
  type FakeSocket = {
    url: string;
    readyState: number;
    close: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    onopen?: () => void;
    onclose?: (evt: unknown) => void;
  };
  const sockets: FakeSocket[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sockets.length = 0;
    mocks.token.mockReset().mockResolvedValue('signed-token');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ success: false }) }));
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 0;
      close = vi.fn();
      send = vi.fn();
      constructor(public url: string) { sockets.push(this as unknown as FakeSocket); }
    });
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('keeps presenting the share token on reconnect after the URL is cleaned', async () => {
    window.history.replaceState({}, '', '/workspace?sessionId=shared-session&token=share-abc');
    const view = renderHook(() => useWebSocket({ ...createMockContext(), userId: 'anon_12345678', identityReady: true }));
    await act(async () => {});
    expect(sockets).toHaveLength(1);
    expect(new URL(sockets[0]!.url).searchParams.get('shareToken')).toBe('share-abc');
    // Session resolution stripped the query string.
    expect(window.location.search).toBe('');

    await act(async () => { sockets[0]!.readyState = 3; sockets[0]!.onclose?.({ code: 1006, reason: '', wasClean: false }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(sockets).toHaveLength(2);
    expect(new URL(sockets[1]!.url).searchParams.get('shareToken')).toBe('share-abc');
    view.unmount();
  });
});
