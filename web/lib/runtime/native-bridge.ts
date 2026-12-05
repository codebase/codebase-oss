// Single IPC surface between the Tauri shell and the web layer.
// The shell dispatches `codebase:runtime-event` CustomEvents on window;
// the web layer subscribes via onRuntimeEvent() and emits via emitToShell().

import { getRuntime } from './detect';

export type RuntimeEvent =
  | { type: 'deep-link'; url: string }
  | { type: 'oauth-callback'; provider: string; code: string }
  | { type: 'app-activated' }
  | { type: 'app-backgrounded' }
  | { type: 'push-token-registered'; token: string };

export type RuntimeEventHandler = (event: RuntimeEvent) => void;

const EVENT_NAME = 'codebase:runtime-event';

const handlers = new Set<RuntimeEventHandler>();
let installedListener: EventListener | null = null;

function installListenerOnce(): void {
  if (installedListener) return;
  if (typeof window === 'undefined') return;
  const listener: EventListener = (e: Event) => {
    const detail = (e as CustomEvent<RuntimeEvent>).detail;
    if (!detail || typeof detail.type !== 'string') return;
    handlers.forEach((h) => {
      try {
        h(detail);
      } catch (err) {
        // Handlers must not bring down the bridge.
        // eslint-disable-next-line no-console
        console.error('[runtime] handler threw', err);
      }
    });
  };
  installedListener = listener;
  window.addEventListener(EVENT_NAME, listener);
}

export function onRuntimeEvent(handler: RuntimeEventHandler): () => void {
  installListenerOnce();
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

export function emitToShell(event: { type: string; payload?: unknown }): void {
  if (getRuntime() === 'web') return;
  if (typeof window === 'undefined') return;
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
    }
  ).__TAURI_INTERNALS__;
  if (!internals?.invoke) return;
  internals.invoke('runtime_event_from_web', { event }).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[runtime] emitToShell failed', err);
  });
}

// Test-only reset. Excluded from public barrel.
export function __resetForTests(): void {
  handlers.clear();
  if (installedListener && typeof window !== 'undefined') {
    window.removeEventListener(EVENT_NAME, installedListener);
  }
  installedListener = null;
}
