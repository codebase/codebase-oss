// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const publishMutateAsync = vi.hoisted(() => vi.fn());
vi.mock('@/lib/trpc', () => ({
  trpc: {
    gallery: {
      publish: { useMutation: () => ({ mutateAsync: publishMutateAsync }) },
      unpublish: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    },
  },
}));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));
vi.mock('../utils', () => ({ isAnonymousUser: (id: string) => id.startsWith('anon_') }));

import { usePublish } from './usePublish';

describe('usePublish', () => {
  beforeEach(() => {
    publishMutateAsync.mockReset().mockResolvedValue({});
  });

  it('asks for confirmation instead of publishing on the first click', () => {
    const { result } = renderHook(() => usePublish('p1', 'user-1', 'Space Game'));
    act(() => { result.current.requestPublish(); });
    expect(publishMutateAsync).not.toHaveBeenCalled();
    expect(result.current.publishModalOpen).toBe(true);
    expect(result.current.publishTitle).toBe('Space Game');
  });

  it('publishes the confirmed title and description', async () => {
    const { result } = renderHook(() => usePublish('p1', 'user-1', 'Space Game'));
    act(() => {
      result.current.requestPublish();
      result.current.setPublishTitle('Space Blaster');
      result.current.setPublishDescription('Arcade shooter');
    });
    await act(async () => { await result.current.handlePublish(); });
    expect(publishMutateAsync).toHaveBeenCalledWith({ projectId: 'p1', title: 'Space Blaster', description: 'Arcade shooter' });
    expect(result.current.publishModalOpen).toBe(false);
  });

  it('does not open the dialog for an anonymous visitor', () => {
    const { result } = renderHook(() => usePublish('p1', 'anon_12345678', 'Space Game'));
    act(() => { result.current.requestPublish(); });
    expect(result.current.publishModalOpen).toBe(false);
  });

  it('wires the workspace toolbar to the confirmation, not the publish itself', () => {
    const page = fs.readFileSync(path.join(__dirname, '..', 'components', 'WorkspacePage.tsx'), 'utf8');
    expect(page).toContain('onClick={isPublished ? handleUnpublish : requestPublish}');
    expect(page).toContain('<PublishGalleryModal');
  });
});
