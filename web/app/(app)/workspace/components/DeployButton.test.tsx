// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeployButton, type DeployButtonProps } from './DeployButton';

const mocks = vi.hoisted(() => ({
  settings: { billing: { billingStatus: 'active', planId: 'pro' } },
  push: vi.fn(),
  setAuthModalReason: vi.fn(),
  setShowAuthModal: vi.fn(),
  queries: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    mocks.queries(getFunctionName(reference), args);
    if (args === 'skip') return undefined;
    return getFunctionName(reference) === 'accountSettings:get' ? mocks.settings : [];
  },
}));
vi.mock('../contexts/WorkspaceContext', () => ({ useOptionalWorkspace: () => mocks }));

function renderButton(props: Partial<DeployButtonProps> = {}) {
  render(
    <MantineProvider env="test">
      <DeployButton userId="test-member" projectId="test-project" qaReady {...props} />
    </MantineProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.settings.billing.planId = 'pro';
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

describe('DeployButton interaction', () => {
  it('opens the real provider menu and then Codebase deployment for a paid member', async () => {
    renderButton();
    const trigger = screen.getByRole('button', { name: 'Deploy this build' });
    fireEvent.click(trigger);
    expect(await screen.findByRole('menuitem', { name: 'Codebase' })).toBeVisible();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Codebase' }));
    expect(screen.getByRole('dialog', { name: 'Deploy to Codebase' })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Deploy$/ })).toBeEnabled();
    expect(screen.getByText('No deployments yet.')).toBeVisible();
    expect(mocks.queries).toHaveBeenCalledWith('deploy:listMyDeployments', { projectId: 'test-project', limit: 5 });
  });

  it('explains the paid-plan requirement without exposing provider actions', async () => {
    mocks.settings.billing.planId = 'free';
    renderButton();
    fireEvent.click(screen.getByTestId('deploy-button'));
    expect(await screen.findByRole('dialog', { name: 'Deploy is on paid plans' })).toBeVisible();
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });

  it('asks anonymous visitors to sign in without opening a deployment', () => {
    renderButton({ userId: 'anonymous' });
    fireEvent.click(screen.getByTestId('deploy-button'));
    expect(mocks.setAuthModalReason).toHaveBeenCalledWith('deploy-requires-auth');
    expect(mocks.setShowAuthModal).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps unfinished builds disabled', () => {
    renderButton({ qaReady: false });
    expect(screen.getByTestId('deploy-button')).toBeDisabled();
    fireEvent.click(screen.getByTestId('deploy-button'));
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });

  it('keeps Base publishing as a direct deployment action', () => {
    renderButton({ baseMode: true });
    fireEvent.click(screen.getByRole('button', { name: 'Publish to Base' }));
    expect(screen.getByRole('dialog', { name: 'Publish Base app' })).toBeVisible();
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });
});
