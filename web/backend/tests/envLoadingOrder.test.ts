import { beforeEach, describe, expect, it, vi } from 'vitest';

const { configMock } = vi.hoisted(() => ({
  configMock: vi.fn(() => ({ parsed: {} })),
}));

vi.mock('dotenv', () => ({
  default: { config: configMock },
}));

describe('backend environment loading', () => {
  beforeEach(() => {
    configMock.mockClear();
  });

  it('lets backend-local config override shared web config', async () => {
    await import('../lib/env.js');

    expect(configMock.mock.calls.map(([options]) => options)).toEqual([
      expect.objectContaining({ path: expect.stringMatching(/\/web\/\.env\.local$/) }),
      expect.objectContaining({
        path: expect.stringMatching(/\/web\/backend\/\.env\.local$/),
        override: true,
      }),
      expect.objectContaining({ path: expect.stringMatching(/\/web\/backend\/\.env$/) }),
      expect.objectContaining({ path: '/etc/codebase/runtime.env', override: true }),
    ]);
  });
});
