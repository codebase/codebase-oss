import { describe, expect, it } from 'vitest';

// @ts-expect-error - plain JS module
import {
  normalizePreviewErrors,
  validatePreviewRuntimeMessage,
} from '../ws/handler.js';

describe('preview runtime payload validation', () => {
  it('rejects non-array preview error payloads', () => {
    const payload = validatePreviewRuntimeMessage({
      type: 'preview-runtime-error',
      previewErrors: { message: 'not an array' },
    });

    expect(payload).toMatchObject({
      ok: false,
      reason: 'invalid-payload',
      errors: [],
    });
  });

  it('sanitizes preview errors before they can become steering context', () => {
    const errors = normalizePreviewErrors([
      {
        type: 'runtime-runtime-runtime-runtime',
        message: 'x'.repeat(700),
        source: 's'.repeat(150),
        line: '-12',
        col: '7.9',
        secret: 'drop-me',
      },
      null,
      'bad-entry',
    ]);

    expect(errors).toEqual([
      {
        type: 'runtime-runtime-runt',
        message: 'x'.repeat(500),
        source: 's'.repeat(100),
        line: 0,
        col: 7,
      },
    ]);
    expect(errors[0]).not.toHaveProperty('secret');
  });

  it('caps runtime error arrays at the websocket boundary', () => {
    const payload = validatePreviewRuntimeMessage({
      type: 'preview-runtime-error',
      projectId: 'project-1',
      previewErrors: Array.from({ length: 25 }, (_, i) => ({
        type: 'resource',
        message: `missing chunk ${i}`,
        source: `chunk-${i}.js`,
        line: 0,
        col: 0,
      })),
    });

    expect(payload.ok).toBe(false);
    expect(payload.reason).toBe('invalid-payload');
  });

  it('accepts an optional project id for session-side hard binding', () => {
    const payload = validatePreviewRuntimeMessage({
      type: 'preview-runtime-error',
      projectId: 'project-1',
      previewErrors: [{
        type: 'resource',
        message: 'Failed to load script: layout-deadbeef.js',
        source: 'layout-deadbeef.js',
        line: 0,
        col: 0,
      }],
    });

    expect(payload).toMatchObject({
      ok: true,
      projectId: 'project-1',
      errors: [{
        type: 'resource',
        message: 'Failed to load script: layout-deadbeef.js',
        source: 'layout-deadbeef.js',
      }],
    });
  });
});
