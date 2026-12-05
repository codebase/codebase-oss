import { describe, expect, it } from 'vitest';

import { previewPortBinding } from '../services/previewSandbox.js';

describe('preview sandbox port binding', () => {
  it('publishes previews only on the host loopback interface', () => {
    expect(previewPortBinding(9000)).toBe('127.0.0.1:9000:3000');
  });

  it.each([0, 65536, 9000.5])('rejects invalid host port %s', (port) => {
    expect(() => previewPortBinding(port)).toThrow('valid integer');
  });
});
