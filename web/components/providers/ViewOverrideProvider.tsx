'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type ViewOverride = 'desktop' | null;

interface ViewOverrideContextValue {
  viewOverride: ViewOverride;
  setViewOverride: (v: ViewOverride) => void;
}

const STORAGE_KEY = 'codebase.viewOverride';
const HTML_ATTR = 'data-view-override';

const defaultValue: ViewOverrideContextValue = {
  viewOverride: null,
  setViewOverride: () => {},
};

const ViewOverrideContext = createContext<ViewOverrideContextValue>(defaultValue);

function readStoredOverride(): ViewOverride {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === 'desktop' ? 'desktop' : null;
  } catch {
    return null;
  }
}

function writeStoredOverride(value: ViewOverride): void {
  if (typeof window === 'undefined') return;
  try {
    if (value === null) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, value);
    }
  } catch {
    // localStorage unavailable (private mode, quota, etc.) — fall through.
  }
}

function applyHtmlAttr(value: ViewOverride): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (value === null) {
    root.removeAttribute(HTML_ATTR);
  } else {
    root.setAttribute(HTML_ATTR, value);
  }
}

export function ViewOverrideProvider({ children }: { children: ReactNode }) {
  const [viewOverride, setViewOverrideState] = useState<ViewOverride>(null);

  useEffect(() => {
    const stored = readStoredOverride();
    if (stored !== null) {
      setViewOverrideState(stored);
      applyHtmlAttr(stored);
    }
  }, []);

  const setViewOverride = useCallback((value: ViewOverride) => {
    setViewOverrideState(value);
    writeStoredOverride(value);
    applyHtmlAttr(value);
  }, []);

  return (
    <ViewOverrideContext.Provider value={{ viewOverride, setViewOverride }}>
      {children}
    </ViewOverrideContext.Provider>
  );
}

export function useViewOverride(): ViewOverrideContextValue {
  return useContext(ViewOverrideContext);
}
