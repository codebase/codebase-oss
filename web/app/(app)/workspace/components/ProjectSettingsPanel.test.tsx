// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColorScheme } from '../types';

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
  unpublish: vi.fn(),
  isPublished: false,
  setAuthModalReason: vi.fn(),
  setShowAuthModal: vi.fn(),
  fetch: vi.fn(),
  project: { name: 'Space Game', slug: 'space-game', visibility: 'private' },
}));

vi.mock('convex/react', () => ({
  useMutation: () => vi.fn(),
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === 'skip') return undefined;
    const name = getFunctionName(reference);
    if (name === 'projects:get') return mocks.project;
    if (name === 'gallery:getPublishStatus') return { isPublished: mocks.isPublished };
    return undefined;
  },
}));
vi.mock('@/lib/trpc', () => ({
  trpc: {
    gallery: {
      publish: { useMutation: () => ({ mutateAsync: mocks.publish }) },
      unpublish: { useMutation: () => ({ mutateAsync: mocks.unpublish }) },
    },
  },
}));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));
vi.mock('@/lib/projectMeta', () => ({ updateProjectGitRepo: vi.fn(), deleteProject: vi.fn() }));
vi.mock('../projectExport', () => ({ requestProjectExport: vi.fn() }));
vi.mock('../contexts/WorkspaceContext', () => ({ useOptionalWorkspace: () => mocks }));

import { ProjectSettingsPanel } from './ProjectSettingsPanel';

const colors = new Proxy({}, { get: () => '#000' }) as ColorScheme;

function openGalleryTab() {
  render(
    <MantineProvider env="test">
      <ProjectSettingsPanel projectId="p1" userId="user-1" colors={colors} isDark={false} />
    </MantineProvider>,
  );
  fireEvent.click(screen.getByText('Gallery'));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isPublished = false;
  mocks.publish.mockResolvedValue({ success: true });
  mocks.unpublish.mockResolvedValue({ success: true });
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProjectSettingsPanel gallery actions', () => {
  it('publishes through the live tRPC procedure, not the removed REST route', async () => {
    openGalleryTab();
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'arcade, space' } });
    fireEvent.click(screen.getByRole('button', { name: /Publish to Gallery/ }));
    await waitFor(() => expect(mocks.publish).toHaveBeenCalledTimes(1));
    expect(mocks.publish).toHaveBeenCalledWith({
      projectId: 'p1',
      title: 'Space Game',
      description: '',
      tags: ['arcade', 'space'],
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('unpublishes through the live tRPC procedure', async () => {
    mocks.isPublished = true;
    openGalleryTab();
    fireEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    await waitFor(() => expect(mocks.unpublish).toHaveBeenCalledWith({ projectId: 'p1' }));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('routes an unauthorized publish to the sign-in modal', async () => {
    mocks.publish.mockRejectedValue(Object.assign(new Error('userId is required'), { data: { code: 'UNAUTHORIZED' } }));
    openGalleryTab();
    fireEvent.click(screen.getByRole('button', { name: /Publish to Gallery/ }));
    await waitFor(() => expect(mocks.setShowAuthModal).toHaveBeenCalledWith(true));
    expect(mocks.setAuthModalReason).toHaveBeenCalledWith('publish-requires-auth');
  });
});
