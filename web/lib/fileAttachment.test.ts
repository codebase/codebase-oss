import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadFiles } from './fileAttachment';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('uploadFiles', () => {
  it('returns parsed attachments from the upload endpoint', async () => {
    const response = {
      ok: true,
      json: vi.fn().mockResolvedValue({ attachments: [{ name: 'hero.png', type: 'image' }], errors: [] }),
    };
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetchMock);

    await expect(uploadFiles([], { timeoutMs: 50 })).resolves.toEqual({
      attachments: [{ name: 'hero.png', type: 'image' }],
      errors: [],
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/upload', expect.objectContaining({
      method: 'POST',
      signal: expect.any(AbortSignal),
    }));
  });

  it('turns a stalled request into a visible timeout error', async () => {
    vi.stubGlobal('fetch', vi.fn((_url, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    })));

    await expect(uploadFiles([], { timeoutMs: 5 })).rejects.toThrow('Upload timed out after 1 seconds');
  });
});
