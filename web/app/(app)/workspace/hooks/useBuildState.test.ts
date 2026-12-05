// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useBuildState } from './useBuildState';

describe('useBuildState', () => {
  it('tracks the ready-early preview and its quality pass, and clears both on reset', () => {
    const { result } = renderHook(() => useBuildState());
    expect(result.current.previewReadyEarly).toBe(false);
    expect(result.current.qualityPass).toBeNull();

    act(() => {
      result.current.setPreviewReadyEarly(true);
      result.current.setQualityPass({ phase: 'step', step: 'checks', message: 'Checking your app in a real browser…' });
    });
    expect(result.current.previewReadyEarly).toBe(true);
    expect(result.current.qualityPass?.message).toBe('Checking your app in a real browser…');

    act(() => result.current.resetBuildState());
    expect(result.current.previewReadyEarly).toBe(false);
    expect(result.current.qualityPass).toBeNull();
  });

  it('compacts repeated visible build-log entries', () => {
    const { result } = renderHook(() => useBuildState());

    act(() => {
      result.current.addLog('task', 'task_update', undefined, 'done');
      result.current.addLog('task', 'task_update', undefined, 'done');
      result.current.addLog('task', 'task_update', undefined, 'done');
    });

    expect(result.current.buildLog).toHaveLength(1);
    expect(result.current.buildLog[0]).toMatchObject({
      text: 'task_update',
      repeatCount: 3,
    });
  });

  it('compacts completed tool rows even when hidden details differ', () => {
    const { result } = renderHook(() => useBuildState());

    act(() => {
      result.current.addLog('tool', 'edit_file completed', 'first result', 'done');
      result.current.addLog('tool', 'edit_file completed', 'second result', 'done');
    });

    expect(result.current.buildLog).toHaveLength(1);
    expect(result.current.buildLog[0]).toMatchObject({
      text: 'edit_file completed',
      detail: 'second result',
      repeatCount: 2,
    });
  });
});
