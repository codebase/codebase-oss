// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import messages from '@/i18n/messages/en.json';

const push = vi.fn();

// Mantine's ScrollArea observes its viewport; jsdom ships no ResizeObserver.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/downloads',
}));
vi.mock('convex/react', () => ({
  useQuery: () => undefined,
  useConvexAuth: () => ({ isAuthenticated: false }),
}));
vi.mock('@mantine/spotlight', () => ({ spotlight: { open: vi.fn() } }));
vi.mock('../utils', () => ({ getOrCreateAnonId: () => 'anon_test' }));
vi.mock('@/convex/_generated/api', () => {
  const stub: unknown = new Proxy({}, { get: () => stub });
  return { api: stub };
});

import { WorkspaceSidebar } from './WorkspaceSidebar';

const PROJECT = {
  currentProjectId: 'proj_1',
  currentProjectName: 'habit-coach-that-turns',
  currentProjectUuid: 'uuid-1',
};

function renderSidebar(props: Record<string, unknown>) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider>
        <WorkspaceSidebar collapsed={false} onToggle={() => {}} {...props} />
      </MantineProvider>
    </NextIntlClientProvider>,
  );
}

describe('WorkspaceSidebar current project parity', () => {
  it.each([true, false])('opens choices from one Build trigger (liveData=%s)', async (liveData) => {
    push.mockClear();
    renderSidebar({ liveData });
    expect(screen.queryByRole('link', { name: 'Create' })).toBeNull();
    const build = screen.getByRole('button', { name: 'Build' });
    expect(build.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(build);
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Build options' })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New build' }));
    expect(push).toHaveBeenCalledWith('/workspace');
  });
  it('opens the same choices from the collapsed left-navbar icon', async () => {
    push.mockClear();
    renderSidebar({ liveData: false, collapsed: true });
    fireEvent.click(screen.getByRole('button', { name: 'Build' }));
    expect(await screen.findByRole('menuitem', { name: 'From GitHub URL…' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'My projects' }));
    expect(push).toHaveBeenCalledWith('/projects');
  });
  // The sidebar is one component rendered by two shells: AppLayout on route-group
  // (shell) pages, and MarketingLayout on Lighthouse-gated public pages like
  // /themes and /, which never mount Convex. Both must show the same sections.
  it.each([
    ['live shell route', true],
    ['Convex-free marketing route', false],
  ])('shows the Current Project section on a %s', (_label, liveData) => {
    renderSidebar({ ...PROJECT, liveData });

    expect(screen.getByTestId('current-project-item')).toBeTruthy();
    expect(screen.getByText('Current Project')).toBeTruthy();
    expect(screen.getByText('habit-coach-that-turns')).toBeTruthy();
  });

  it.each([
    ['live shell route', true],
    ['Convex-free marketing route', false],
  ])('shows the collapsed rail indicator on a %s', (_label, liveData) => {
    renderSidebar({ ...PROJECT, liveData, collapsed: true });

    expect(screen.getByTestId('current-project-collapsed')).toBeTruthy();
  });

  it.each([
    ['live shell route', true],
    ['Convex-free marketing route', false],
  ])('omits the section on a %s with no current project', (_label, liveData) => {
    renderSidebar({ liveData });

    expect(screen.queryByTestId('current-project-item')).toBeNull();
  });

  it('falls back to the untitled label when the cached name is missing', () => {
    renderSidebar({ currentProjectId: 'proj_1', currentProjectUuid: 'uuid-1', liveData: false });

    expect(screen.getByTestId('current-project-item').textContent).toContain('Untitled');
  });
});
