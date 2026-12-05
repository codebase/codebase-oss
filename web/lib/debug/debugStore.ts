/**
 * Global debug log store — captures errors and exposes them to the debug panel.
 *
 * Panel toggle: Ctrl+Shift then Q → W → E (see DebugPanel).
 */

export type DebugLevel = 'error' | 'warn' | 'info';

export interface DebugEntry {
  id: string;
  timestamp: number;
  level: DebugLevel;
  title: string;
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
  source?: string;
}

interface DebugState {
  entries: DebugEntry[];
  open: boolean;
  debugMode: boolean;
  focusedEntryId: string | null;
}

const STORAGE_KEY = 'codebase_debug_mode';
const MAX_ENTRIES = 200;

let state: DebugState = {
  entries: [],
  open: false,
  debugMode: false,
  focusedEntryId: null,
};

const listeners = new Set<() => void>();
let globalHandlersAttached = false;

function emit() {
  for (const l of listeners) l();
}

function setState(next: Partial<DebugState>) {
  state = { ...state, ...next };
  emit();
}

function nextId(): string {
  return `dbg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const debugStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  getSnapshot(): DebugState {
    return state;
  },

  getServerSnapshot(): DebugState {
    return state;
  },

  add(entry: Omit<DebugEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: number }): string {
    const full: DebugEntry = {
      id: entry.id ?? nextId(),
      timestamp: entry.timestamp ?? Date.now(),
      level: entry.level,
      title: entry.title,
      message: entry.message,
      stack: entry.stack,
      context: entry.context,
      source: entry.source,
    };
    const entries = [full, ...state.entries].slice(0, MAX_ENTRIES);
    setState({ entries });
    return full.id;
  },

  clear() {
    setState({ entries: [], focusedEntryId: null });
  },

  setOpen(open: boolean) {
    setState({ open });
  },

  toggleOpen() {
    setState({ open: !state.open });
  },

  focus(entryId: string) {
    setState({ open: true, focusedEntryId: entryId });
  },

  clearFocus() {
    setState({ focusedEntryId: null });
  },

  setDebugMode(debugMode: boolean) {
    if (typeof window !== 'undefined') {
      try {
        if (debugMode) localStorage.setItem(STORAGE_KEY, '1');
        else localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore storage errors
      }
    }
    setState({ debugMode });
  },

  /**
   * Attach window-level error listeners exactly once.
   * Safe to call from multiple mounts.
   */
  attachGlobalHandlers() {
    if (globalHandlersAttached || typeof window === 'undefined') return;
    globalHandlersAttached = true;

    try {
      if (localStorage.getItem(STORAGE_KEY) === '1') {
        state.debugMode = true;
      }
    } catch {
      // ignore
    }

    window.addEventListener('error', (event) => {
      debugStore.add({
        level: 'error',
        title: 'Uncaught error',
        message: event.message || String(event.error ?? 'Unknown error'),
        stack: event.error instanceof Error ? event.error.stack : undefined,
        source: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
      });
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      const isError = reason instanceof Error;
      debugStore.add({
        level: 'error',
        title: 'Unhandled promise rejection',
        message: isError ? reason.message : String(reason),
        stack: isError ? reason.stack : undefined,
      });
    });
  },
};
