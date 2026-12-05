// @vitest-environment jsdom
/**
 * A build whose chosen model's provider was unavailable says which model
 * actually ran.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { notifications } from '@mantine/notifications';
import { createMockContext } from './mockContext';
import { handleModelFallback } from '../metadataHandlers';
import { MODEL_AVAILABILITY_CHANGED_EVENT } from '../../useModels';

vi.mock('@mantine/notifications', () => ({
  notifications: { show: vi.fn() },
}));

beforeEach(() => {
  vi.mocked(notifications.show).mockClear();
});

describe('handleModelFallback', () => {
  it('shows the model that actually ran and says why', () => {
    const ctx = createMockContext();
    handleModelFallback({
      fromModel: 'glm-5.2',
      toModel: 'MiniMax-M2.7-highspeed',
      fromModelName: 'GLM 5.2',
      toModelName: 'MiniMax 2.7 Fast',
      message: 'GLM 5.2 is temporarily unavailable, so MiniMax 2.7 Fast is building this instead.',
    }, ctx);
    expect(ctx.setCurrentModel).toHaveBeenCalledWith('MiniMax-M2.7-highspeed');
    expect(ctx.addLog).toHaveBeenCalledWith(
      'info',
      'GLM 5.2 is temporarily unavailable, so MiniMax 2.7 Fast is building this instead.',
    );
  });

  it('falls back to the model names when no message is sent', () => {
    const ctx = createMockContext();
    handleModelFallback({ fromModelName: 'GLM 5.2', toModel: 'm2', toModelName: 'MiniMax' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'GLM 5.2 is temporarily unavailable, so MiniMax is building this instead.');
  });

  it('ignores a payload without a target model', () => {
    const ctx = createMockContext();
    handleModelFallback({}, ctx);
    expect(ctx.setCurrentModel).not.toHaveBeenCalled();
    expect(notifications.show).not.toHaveBeenCalled();
  });

  it('tells the user in a toast, not only the activity log', () => {
    const ctx = createMockContext();
    handleModelFallback({ fromModelName: 'GLM 5.2', toModel: 'm2', toModelName: 'MiniMax' }, ctx);
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({
      message: 'GLM 5.2 is temporarily unavailable, so MiniMax is building this instead.',
    }));
  });

  it('asks the model picker to refresh so the unavailable model greys out', () => {
    const ctx = createMockContext();
    const listener = vi.fn();
    window.addEventListener(MODEL_AVAILABILITY_CHANGED_EVENT, listener);
    handleModelFallback({ fromModel: 'glm-5.2', toModel: 'm2' }, ctx);
    window.removeEventListener(MODEL_AVAILABILITY_CHANGED_EVENT, listener);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
