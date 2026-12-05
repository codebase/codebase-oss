// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  loaders: [] as Array<() => Promise<unknown>>,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => nav.params,
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  usePathname: () => '/workspace/uuid-1',
}));
// Record which module the route lazy-loads and stand in a marker for it.
vi.mock('next/dynamic', () => ({
  default: (loader: () => Promise<unknown>) => {
    nav.loaders.push(loader);
    return function WorkspaceSurface() {
      return <div data-testid="workspace-surface" />;
    };
  },
}));
vi.mock('../contexts/WorkspaceContext', () => ({
  WorkspaceProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/providers/ConvexClientProvider', () => ({
  useConvexAvailability: () => ({ available: true, required: true }),
}));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));

import Page from './page';
import { withoutRetiredModeParams } from '../hooks/retiredModeParams';

const WEB_DIR = path.resolve(__dirname, '..', '..', '..', '..');
const read = (relative: string) => readFileSync(path.join(WEB_DIR, relative), 'utf8');

afterEach(() => {
  nav.replace.mockClear();
});

describe('/workspace/[id] renders one workspace', () => {
  it('lazy-loads exactly one surface', () => {
    expect(nav.loaders).toHaveLength(1);
    const source = read('app/(app)/workspace/[id]/page.tsx');
    expect(source).toContain("import('../components/WorkspacePage')");
    expect(source).toContain("import '../components/workspace-desktop.css'");
    expect(source).not.toMatch(/isEasyMode|toggleMode|shiftKey/);
  });

  it('offers no mode switch in the command palette', () => {
    const spotlight = read('components/layout/SearchSpotlight.tsx');
    expect(spotlight).not.toMatch(/toggle-mode|toggleMode|Easy Mode|Advanced Mode|searchParams/);
  });

  it.each([
    [''],
    ['mode=easy'],
    ['easy-mode'],
    ['mode=advanced'],
    ['create=1&draft=uuid-1'],
    ['base=1&scaffold=scaffold-base&recipe=payments&prompt=tip+jar'],
  ])('renders the same page for "?%s"', (query) => {
    nav.params = new URLSearchParams(query);
    const { unmount } = render(<Page />);
    expect(screen.getAllByTestId('workspace-surface')).toHaveLength(1);
    unmount();
  });

  it('drops retired mode params from old links and keeps the rest', () => {
    nav.params = new URLSearchParams('mode=easy&base=1&scaffold=scaffold-base&recipe=payments&prompt=tip+jar');
    render(<Page />);
    expect(nav.replace).toHaveBeenCalledWith('/workspace/uuid-1?base=1&scaffold=scaffold-base&recipe=payments&prompt=tip+jar');
  });

  it('leaves a clean URL alone', () => {
    nav.params = new URLSearchParams('base=1&scaffold=scaffold-base&recipe=payments&prompt=tip+jar');
    render(<Page />);
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe('withoutRetiredModeParams', () => {
  it('returns null when no retired param is present', () => {
    expect(withoutRetiredModeParams(new URLSearchParams('create=1&draft=d'))).toBeNull();
  });

  it('strips both spellings and returns an empty string when nothing is left', () => {
    expect(withoutRetiredModeParams(new URLSearchParams('easy-mode&mode=easy'))).toBe('');
  });
});

describe('handoff params survive without a mode param', () => {
  it('launches the Base builder with base, scaffold, recipe and prompt only', () => {
    const baseBuilder = read('app/base-builder/page.tsx');
    expect(baseBuilder).toContain('new URLSearchParams({ base: "1", scaffold: activeApp.scaffold, recipe, prompt: p })');
    expect(baseBuilder).toContain('window.location.href = `/workspace?${params.toString()}`');
    expect(baseBuilder).not.toMatch(/mode:\s*"easy"/);
  });

  it('reads the Base and Create handoff params in the workspace page', () => {
    const page = read('app/(app)/workspace/components/WorkspacePage.tsx');
    expect(page).toContain("searchParams.get('base') === '1'");
    expect(page).toContain("searchParams.get('scaffold')");
    expect(page).toContain("searchParams.get('prompt')");
    expect(page).toContain("searchParams.get('create') === '1'");
  });

  it('forwards the Base recipe with the scaffold pin', () => {
    const page = read('app/(app)/workspace/components/WorkspacePage.tsx');
    expect(page).toContain("createHandoff?.recipe ?? searchParams.get('recipe')");
    // Only a recipe the catalog knows, and only on the Base scaffold, reaches the backend.
    expect(page).toContain('isBaseScaffold(pinnedScaffold) && isBaseRecipe(requestedRecipe) ? requestedRecipe : null');
    expect(page).toContain("safeSend({ type: 'set-scaffold', scaffoldId: pinnedScaffold, recipe: pinnedRecipe })");
    expect(page).toContain('baseAppFor(pinnedRecipe)');
  });

  it('redirects legacy /create links to the same workspace entry', () => {
    const create = read('app/(app)/(shell)/create/page.tsx');
    expect(create).toContain('redirect(`/workspace${query ? `?${query}` : \'\'}`)');
    expect(create).not.toContain('mode=easy');
  });

  it('keeps the query string through the bare /workspace redirect', () => {
    const redirect = read('app/(app)/workspace/page.tsx');
    expect(redirect).toMatch(/redirect\(`\/workspace\/\$\{randomUUID\(\)\}\$\{buildQueryString\(resolvedSearchParams\)\}`\)/);
  });
});
