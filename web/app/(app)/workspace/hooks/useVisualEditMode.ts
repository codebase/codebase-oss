'use client';

import { useState, useCallback, useEffect } from 'react';

export type VisualEditMode = 'none' | 'select' | 'tweaks' | 'comment' | 'edit-text' | 'knobs' | 'draw' | 'zoom';

export interface VisualEditState {
  mode: VisualEditMode;
  setMode: (mode: VisualEditMode) => void;
  toggleMode: (mode: VisualEditMode) => void;
}

/**
 * Master state machine for the visual editing toolbar.
 * Only one mode can be active at a time. Esc exits any mode.
 */
export function useVisualEditMode(disabled = false): VisualEditState {
  const [mode, setModeRaw] = useState<VisualEditMode>('none');

  const setMode = useCallback((next: VisualEditMode) => {
    if (disabled) return;
    setModeRaw(next);
  }, [disabled]);

  const toggleMode = useCallback((target: VisualEditMode) => {
    if (disabled) return;
    setModeRaw((prev) => (prev === target ? 'none' : target));
  }, [disabled]);

  // Esc exits any active mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mode !== 'none') {
        e.preventDefault();
        setModeRaw('none');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mode]);

  // Disable resets mode
  useEffect(() => {
    if (disabled && mode !== 'none') setModeRaw('none');
  }, [disabled, mode]);

  return { mode, setMode, toggleMode };
}
