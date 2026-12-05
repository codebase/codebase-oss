// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/i18n/messages/en.json';
import {
  STORAGE_KEY,
  useCurrentProjectStore,
} from '@/lib/stores/currentProjectStore';

const pathname = '/downloads';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => pathname,
}));
vi.mock('convex/react', () => ({
  useQuery: () => undefined,
  useConvexAuth: () => ({ isAuthenticated: false }),
}));
vi.mock('@mantine/spotlight', () => ({ spotlight: { open: vi.fn() } }));
vi.mock('@/app/(app)/workspace/utils', () => ({ getOrCreateAnonId: () => 'anon_test' }));
vi.mock('@/convex/_generated/api', () => {
  const stub: unknown = new Proxy({}, { get: () => stub });
  return { api: stub };
});
// The marketing shell only mounts its sidebar on desktop.
vi.mock('@/lib/hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({ isDesktop: true, isMobile: false, isTablet: false }),
}));
// Aurora/Particles are WebGL; the footer/header/spotlight are irrelevant here.
vi.mock('@/components/effects', () => ({
  Aurora: () => null,
  Particles: () => null,
}));
vi.mock('./MarketingHeader', () => ({ MarketingHeader: () => null }));
vi.mock('./Footer', () => ({ Footer: () => null }));
vi.mock('./SearchSpotlight', () => ({ SearchSpotlight: () => null }));

import { MarketingLayout } from './MarketingLayout';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  globalThis.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof matchMedia;
});

function renderMarketing() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider>
        <MarketingLayout background="none">
          <div>content</div>
        </MarketingLayout>
      </MantineProvider>
    </NextIntlClientProvider>,
  );
}

describe('MarketingLayout sidebar current project', () => {
  beforeEach(() => {
    localStorage.clear();
    // The sidebar only mounts once its persisted collapse preference resolves.
    localStorage.setItem('codebase-sidebar-collapsed', 'false');
    useCurrentProjectStore.setState({ currentProject: null });
  });

  it('renders the Current Project the app shell resolved, with no Convex client', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: { currentProject: { projectId: 'proj_1', name: 'habit-coach-that-turns', uuid: 'uuid-1' } },
        version: 1,
      }),
    );
    useCurrentProjectStore.persist.rehydrate();

    renderMarketing();

    expect(screen.getByTestId('current-project-item')).toBeTruthy();
    expect(screen.getByText('habit-coach-that-turns')).toBeTruthy();
  });

  it('omits the section when the shell has never resolved a project', () => {
    renderMarketing();

    expect(screen.queryByTestId('current-project-item')).toBeNull();
  });
});
