// @vitest-environment jsdom
/**
 * Submitting from a draft workspace creates the project and moves the URL to
 * it. Production (2026-09-27) closed the socket twice during that move: once
 * when router.replace remounted the provider ("effect cleanup") and again
 * when route hydration reloaded the same session. A build refusal sent in
 * that gap was lost. The move must keep the one live socket.
 */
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
  getStoredAnonId: () => null,
  safeUUID: () => 'draft-session',
}));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn(), update: vi.fn() } }));

import { useWebSocket } from './useWebSocket';
import { useWorkspaceRouteHandoff } from './useWorkspaceRouteHandoff';
import { planSessionLoad } from './sessionLoadPlan';
import { isWorkspaceRestorePending, resolveEasySurface } from '../components/easyModeStateMachine';

type FakeSocket = {
  url: string;
  readyState: number;
  close: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
};

describe('route handoff after project creation', () => {
  const sockets: FakeSocket[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sockets.length = 0;
    window.history.replaceState({}, '', '/workspace/draft-uuid?create=1');
    mocks.token.mockReset().mockResolvedValue('signed-token');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ success: false }) }));
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 0;
      close = vi.fn();
      send = vi.fn();
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      constructor(public url: string) { sockets.push(this as unknown as FakeSocket); }
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('opens at most one socket and keeps it while the URL moves to the project', async () => {
    const ctx = createMockContext({ sessionIdRef: { current: '' } });
    const view = renderHook(() => {
      const handoff = useWorkspaceRouteHandoff('draft-uuid', '/workspace');
      const socket = useWebSocket({
        ...ctx,
        userId: 'user@example.com',
        identityReady: true,
        navigateToWorkspace: handoff.adoptWorkspaceRoute,
      });
      return { handoff, socket };
    });
    await act(async () => {});
    expect(sockets).toHaveLength(1);

    const live = sockets[0]!;
    await act(async () => { live.readyState = 1; live.onopen?.(); });
    await act(async () => {
      live.onmessage?.({ data: JSON.stringify({ type: 'project-created', projectId: '29d65877', projectUuid: 'project-uuid' }) });
    });

    expect(window.location.pathname).toBe('/workspace/project-uuid');
    expect(window.location.search).toBe('?create=1');
    expect(view.result.current.handoff.urlProjectUuid).toBe('project-uuid');
    expect(sockets).toHaveLength(1);
    expect(live.close).not.toHaveBeenCalled();

    // Route hydration then resolves the same session for the project URL.
    const boundSession = ctx.sessionIdRef.current;
    expect(boundSession).toBe('draft-session');
    expect(planSessionLoad({ sessionIdToLoad: boundSession, boundSessionId: boundSession }))
      .toEqual({ reconnect: false, messages: 'fill-if-empty', resetBuildState: false });

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(sockets).toHaveLength(1);
    view.unmount();
  });

  it('lands a finished build on its preview, not on restoring (2026-09-27)', async () => {
    // Production: the private preview rendered during the build, the backend
    // reported "Build complete", and in that same second the page switched
    // to "Restoring your workspace", then to restore-failed. A brand-new
    // session has nothing on the server to restore, so no session-restored
    // ever arrives on the socket that created the project.
    const ctx = createMockContext({ sessionIdRef: { current: '' } });
    const view = renderHook(() => {
      const handoff = useWorkspaceRouteHandoff('draft-uuid', '/workspace');
      const socket = useWebSocket({
        ...ctx,
        userId: 'user@example.com',
        identityReady: true,
        navigateToWorkspace: handoff.adoptWorkspaceRoute,
      });
      return { handoff, socket };
    });
    await act(async () => {});
    const live = sockets[0]!;
    await act(async () => { live.readyState = 1; live.onopen?.(); });
    await act(async () => {
      live.onmessage?.({ data: JSON.stringify({ type: 'ready', sessionId: 'draft-session' }) });
      live.onmessage?.({ data: JSON.stringify({ type: 'project-created', projectId: '29d65877', projectUuid: 'project-uuid' }) });
    });

    const restorePending = isWorkspaceRestorePending({
      urlProjectUuid: view.result.current.handoff.urlProjectUuid,
      urlProject: { sessionId: 'draft-session' },
      currentSessionId: 'draft-session',
      snapshotSessionId: view.result.current.socket.restoredSessionId,
      projectId: '29d65877',
      buildOutcome: 'success',
      buildCompleted: true,
    });
    expect(restorePending).toBe(false);
    expect(resolveEasySurface({
      machineState: 'complete',
      isGenerating: false,
      buildCompleted: true,
      buildOutcome: 'success',
      hasPreview: true,
      previewIsBuilding: false,
      restorePending,
    })).toBe('complete');
    expect(live.close).not.toHaveBeenCalled();
    view.unmount();
  });

  it('retires the adoption once the route really changes', () => {
    const view = renderHook(({ route }) => useWorkspaceRouteHandoff(route, '/workspace'), {
      initialProps: { route: 'draft-uuid' as string | null },
    });
    act(() => view.result.current.adoptWorkspaceRoute('project-uuid'));
    expect(view.result.current.urlProjectUuid).toBe('project-uuid');

    view.rerender({ route: 'other-project' });
    expect(view.result.current.urlProjectUuid).toBe('other-project');
  });
});

describe('loading a saved session', () => {
  it('switches sockets and transcript for a different session', () => {
    expect(planSessionLoad({ sessionIdToLoad: 'b', boundSessionId: 'a' }))
      .toEqual({ reconnect: true, messages: 'replace', resetBuildState: true });
    expect(planSessionLoad({ sessionIdToLoad: 'b', boundSessionId: '' }).reconnect).toBe(true);
  });
});
