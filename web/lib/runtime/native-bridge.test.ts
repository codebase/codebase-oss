// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import {
  onRuntimeEvent,
  emitToShell,
  __resetForTests,
  type RuntimeEvent,
} from './native-bridge';

const EVENT_NAME = 'codebase:runtime-event';

function dispatch(detail: RuntimeEvent): void {
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail }));
}

beforeEach(() => {
  __resetForTests();
  vi.unstubAllEnvs();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  __resetForTests();
});

describe('onRuntimeEvent', () => {
  it('invokes the handler when a CustomEvent is dispatched', () => {
    const handler = vi.fn();
    onRuntimeEvent(handler);
    dispatch({ type: 'app-activated' });
    expect(handler).toHaveBeenCalledWith({ type: 'app-activated' });
  });

  it('supports multiple subscribers', () => {
    const a = vi.fn();
    const b = vi.fn();
    onRuntimeEvent(a);
    onRuntimeEvent(b);
    dispatch({ type: 'oauth-callback', provider: 'google', code: 'xyz' });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('returns an unsubscribe function', () => {
    const handler = vi.fn();
    const off = onRuntimeEvent(handler);
    off();
    dispatch({ type: 'app-backgrounded' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('ignores malformed events', () => {
    const handler = vi.fn();
    onRuntimeEvent(handler);
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: null }));
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { type: 123 } }));
    expect(handler).not.toHaveBeenCalled();
  });

  it('isolates handler errors so other subscribers still fire', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = vi.fn(() => {
      throw new Error('boom');
    });
    const b = vi.fn();
    onRuntimeEvent(a);
    onRuntimeEvent(b);
    dispatch({ type: 'app-activated' });
    expect(a).toHaveBeenCalled();
    expect(b).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

describe('emitToShell', () => {
  it('does nothing on web (flag off)', () => {
    const invoke = vi.fn();
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invoke } }).__TAURI_INTERNALS__ = {
      invoke,
    };
    emitToShell({ type: 'mode-changed', payload: { mode: 'easy' } });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('forwards to tauri invoke when in Tauri runtime', () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    window.history.replaceState({}, '', '/?runtime=tauri&platform=macos');
    const invoke = vi.fn(async () => undefined);
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invoke } }).__TAURI_INTERNALS__ = {
      invoke,
    };
    emitToShell({ type: 'mode-changed', payload: { mode: 'easy' } });
    expect(invoke).toHaveBeenCalledWith('runtime_event_from_web', {
      event: { type: 'mode-changed', payload: { mode: 'easy' } },
    });
  });

  it('swallows invoke rejections without throwing', async () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    window.history.replaceState({}, '', '/?runtime=tauri&platform=macos');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const invoke = vi.fn(async () => {
      throw new Error('shell offline');
    });
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invoke } }).__TAURI_INTERNALS__ = {
      invoke,
    };
    expect(() => emitToShell({ type: 'noop' })).not.toThrow();
    // Allow the rejection microtask to flush
    await new Promise((r) => setTimeout(r, 0));
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});
