import { describe, it, expect } from 'vitest';
import { resolveKeyAction } from './chatInputKeys';

type KeyCtx = Parameters<typeof resolveKeyAction>[1];

function makeCtx(partial: Partial<KeyCtx> = {}): KeyCtx {
  return {
    value: '',
    paletteOpen: false,
    lastSentMessage: null,
    ...partial,
  };
}

describe('resolveKeyAction', () => {
  it('Cmd+K opens the palette', () => {
    const action = resolveKeyAction(
      { key: 'k', metaKey: true, ctrlKey: false, shiftKey: false },
      makeCtx(),
    );
    expect(action).toEqual({ type: 'open-palette' });
  });

  it('Ctrl+K opens the palette', () => {
    const action = resolveKeyAction(
      { key: 'k', metaKey: false, ctrlKey: true, shiftKey: false },
      makeCtx(),
    );
    expect(action).toEqual({ type: 'open-palette' });
  });

  it('ArrowUp in empty input recalls the last sent message', () => {
    const action = resolveKeyAction(
      { key: 'ArrowUp', metaKey: false, ctrlKey: false, shiftKey: false },
      makeCtx({ value: '', lastSentMessage: 'previous prompt' }),
    );
    expect(action).toEqual({ type: 'recall', message: 'previous prompt' });
  });

  it('ArrowUp does nothing when the input has content', () => {
    const action = resolveKeyAction(
      { key: 'ArrowUp', metaKey: false, ctrlKey: false, shiftKey: false },
      makeCtx({ value: 'half-typed', lastSentMessage: 'previous' }),
    );
    expect(action).toBeNull();
  });

  it('ArrowUp does nothing when there is no last-sent message', () => {
    const action = resolveKeyAction(
      { key: 'ArrowUp', metaKey: false, ctrlKey: false, shiftKey: false },
      makeCtx({ value: '', lastSentMessage: null }),
    );
    expect(action).toBeNull();
  });

  it('ArrowUp does nothing when palette is already open (palette uses arrows to navigate)', () => {
    const action = resolveKeyAction(
      { key: 'ArrowUp', metaKey: false, ctrlKey: false, shiftKey: false },
      makeCtx({ value: '', lastSentMessage: 'prev', paletteOpen: true }),
    );
    expect(action).toBeNull();
  });

  it('returns null for non-hotkey keys', () => {
    const action = resolveKeyAction(
      { key: 'a', metaKey: false, ctrlKey: false, shiftKey: false },
      makeCtx(),
    );
    expect(action).toBeNull();
  });
});
