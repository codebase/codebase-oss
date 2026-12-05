'use client';

import { useCallback, useEffect, useState } from 'react';

export type MobileTab = 'left' | 'right';

const STORAGE_KEY = 'workspace.mobileTab';

function readStored(): MobileTab | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = window.sessionStorage.getItem(STORAGE_KEY);
    return v === 'left' || v === 'right' ? v : null;
  } catch {
    return null;
  }
}

export function useMobileTab(defaultTab: MobileTab = 'left'): [MobileTab, (tab: MobileTab) => void] {
  const [tab, setTabState] = useState<MobileTab>(defaultTab);

  useEffect(() => {
    const stored = readStored();
    if (stored) setTabState(stored);
  }, []);

  const setTab = useCallback((next: MobileTab) => {
    setTabState(next);
    if (typeof window === 'undefined') return;
    try { window.sessionStorage.setItem(STORAGE_KEY, next); } catch { /* sessionStorage unavailable */ }
  }, []);

  return [tab, setTab];
}
