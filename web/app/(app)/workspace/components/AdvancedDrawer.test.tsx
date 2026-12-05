// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import messages from '@/i18n/messages/en.json';
import type { FileInfo } from '../types';

const refreshCommits = vi.fn(async () => {});
const setFiles = vi.fn();
const workspace = {
  files: [] as FileInfo[],
  setFiles,
  projectId: 'proj_1',
  buildState: { buildLog: [], isGenerating: false, currentProgressStep: '' },
  gitHistory: {
    gitCommits: [], gitBranches: [], currentBranch: 'main',
    branchLoading: false, branchActionLoading: false, branchDiff: null, branchDiffLoading: false,
    gitExpandedCommit: null, gitDiffContent: '', gitDiffLoading: false, gitReverting: false,
    handleShowDiff: vi.fn(), handleRevert: vi.fn(), handleSwitchBranch: vi.fn(),
    handleShowBranchDiff: vi.fn(), handleMergeBranch: vi.fn(),
    refreshCommits, refreshBranches: vi.fn(async () => {}),
  },
  userProfile: { userId: 'anon_test' },
  appName: 'Habit tracker',
  planMarkdown: null,
  planLoading: false,
  buildTasks: { tasks: [] },
  presence: { peerMessages: [], tasks: [] },
  preview: { previewErrors: [] },
  websocket: { connected: true, safeSend: vi.fn(() => true) },
  messages: [
    { id: 'u1', role: 'user', content: 'A habit tracker', timestamp: '2026-09-01T10:00:00.000Z' },
    { id: 'a1', role: 'assistant', content: 'Built your habit tracker.', timestamp: '2026-09-01T10:02:00.000Z' },
    { id: 'u2', role: 'user', content: 'Add a streak counter', timestamp: '2026-09-01T10:05:00.000Z' },
  ],
};

vi.mock('../contexts/WorkspaceContext', () => ({
  useWorkspace: () => workspace,
  useOptionalWorkspace: () => null,
}));
vi.mock('@/lib/hooks', () => ({
  useBreakpoint: () => ({ bp: 'lg', isMobile: false, isTablet: false, isTouchLikely: false }),
}));
vi.mock('convex/react', () => ({
  useQuery: () => undefined,
  useMutation: () => vi.fn(),
}));
vi.mock('@/convex/_generated/api', () => {
  const stub: unknown = new Proxy({}, { get: () => stub });
  return { api: stub };
});
vi.mock('@/lib/projectMeta', () => ({ updateProjectGitRepo: vi.fn(), deleteProject: vi.fn() }));
vi.mock('@/lib/trpc', () => ({
  trpc: {
    gallery: {
      publish: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      unpublish: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    },
  },
}));
vi.mock('@/lib/backendAuth', () => ({
  getBackendAuthToken: async () => null,
  authedBackendFetch: (url: string, init?: RequestInit) => fetch(url, init),
}));
// Monaco is loaded through next/dynamic by the editor and the diff viewer;
// neither is on the paths exercised here.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import { AdvancedDrawer, type AdvancedDrawerTab } from './AdvancedDrawer';

beforeAll(() => {
  HTMLElement.prototype.scrollTo = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  vi.unstubAllGlobals();
  refreshCommits.mockClear();
  setFiles.mockClear();
});

function Harness({ initialTab = 'files', opened = true, onPrefillPrompt = () => {}, presentation = 'drawer' }: {
  initialTab?: AdvancedDrawerTab; opened?: boolean; onPrefillPrompt?: (text: string) => void;
  presentation?: 'drawer' | 'panel';
}) {
  const [tab, setTab] = useState<AdvancedDrawerTab>(initialTab);
  return (
    <MantineProvider>
      <NextIntlClientProvider locale="en" messages={messages}>
        <AdvancedDrawer
          presentation={presentation}
          opened={opened}
          onClose={() => {}}
          tab={tab}
          onTabChange={setTab}
          isDark
          onPrefillPrompt={onPrefillPrompt}
        ><iframe title="Running preview" src="about:blank" /></AdvancedDrawer>
      </NextIntlClientProvider>
    </MantineProvider>
  );
}

const w = messages.workspace;

describe('AdvancedDrawer', () => {
  it('restores right-side project tools and a separate activity dock', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) })));
    render(<Harness initialTab="preview" presentation="panel" />);
    expect(screen.getByRole('region', { name: 'Desktop workbench' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Build' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Expand activity' })).toHaveAttribute('aria-expanded', 'false');
    const preview = screen.getByTitle('Running preview');
    for (const name of ['Plan', 'Database', 'Arcade', 'Debug', 'Chat', 'Tasks']) expect(screen.getByRole('tab', { name })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: w.tabBar.files }));
    expect(await screen.findByText(w.filesPanel.emptyTitle)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: w.bottomPanel.logs }));
    expect(await screen.findByText(w.logsPanel.buildLogsAppear)).toBeInTheDocument();
    expect(screen.getByTitle('Running preview')).toBe(preview);
    fireEvent.click(screen.getByRole('tab', { name: 'Build' }));
    expect(screen.getByTitle('Running preview')).toBe(preview);
  });

  it('falls back to Files when a compact drawer has no desktop conversation', () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) })));
    render(<Harness initialTab="chat" />);
    expect(screen.getByRole('tab', { name: w.tabBar.files })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens the default Logs tab when clicked without switching the main Build view', () => {
    render(<Harness initialTab="preview" presentation="panel" />);
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));
    expect(screen.getByRole('button', { name: 'Collapse activity' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('tab', { name: 'Build' })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the selected main tool when opening and collapsing the activity dock', () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) })));
    render(<Harness initialTab="preview" presentation="panel" />);
    fireEvent.click(screen.getByRole('tab', { name: 'Files' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Tasks' }));
    expect(screen.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('No tasks yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse activity' }));
    expect(screen.getByRole('button', { name: 'Expand activity' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));
    expect(screen.getByRole('button', { name: 'Collapse activity' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
  });

  it('retains a team message if the socket rejects it, and clears only after acceptance', () => {
    render(<Harness initialTab="peer-chat" presentation="panel" />);
    workspace.websocket.safeSend.mockReturnValueOnce(false).mockReturnValueOnce(true);
    const input = screen.getByRole('textbox', { name: 'Message collaborators' });
    fireEvent.change(input, { target: { value: 'Please check the preview' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(input).toHaveValue('Please check the preview');
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(input).toHaveValue('');
    expect(workspace.websocket.safeSend).toHaveBeenLastCalledWith({ type: 'peer-chat', content: 'Please check the preview' });
  });

  it('keeps the preview outside a closed compact tools drawer', () => {
    render(<Harness opened={false} />);
    expect(screen.getByTitle('Running preview')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Desktop workbench' })).not.toBeInTheDocument();
  });
  it('renders nothing while closed', () => {
    render(<Harness opened={false} />);
    expect(screen.queryByText(w.easy.toolbar.advanced)).not.toBeInTheDocument();
  });

  it('opens on Files and re-reads the project tree from disk', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => ({ ok: true, json: async () => ({ files: [] }) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<Harness />);

    expect(screen.getByText(w.easy.toolbar.advanced)).toBeInTheDocument();
    expect(screen.getByText(w.filesPanel.emptyTitle)).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/project\/proj_1\/files$/);
  });

  it('switches to Logs, History and Settings from the tab strip', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) })));
    render(<Harness />);

    fireEvent.click(screen.getByRole('tab', { name: w.bottomPanel.logs }));
    expect(await screen.findByText(w.logsPanel.buildLogsAppear)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: w.bottomPanel.history }));
    await waitFor(() => expect(refreshCommits).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('tab', { name: w.tabBar.settings }));
    // Convex is stubbed to still-loading, so the settings panel shows its loading state.
    expect(await screen.findByText('Loading settings...')).toBeInTheDocument();
  });
});

describe('AdvancedDrawer prompts tab', () => {
  it('lists the session prompts newest first and puts one back in the prompt bar', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) })));
    const onPrefillPrompt = vi.fn();
    render(<Harness initialTab="prompts" onPrefillPrompt={onPrefillPrompt} />);

    const entries = await screen.findAllByTestId('prompt-history-entry');
    expect(entries).toHaveLength(2);
    expect(entries[0]).toHaveTextContent('Add a streak counter');
    expect(entries[0]).toHaveTextContent(w.promptsPanel.noOutcome);
    expect(entries[1]).toHaveTextContent('Built your habit tracker.');

    fireEvent.click(screen.getAllByRole('button', { name: w.promptsPanel.reuse })[1]!);
    expect(onPrefillPrompt).toHaveBeenCalledWith('A habit tracker');
  });
});

describe('AdvancedDrawer panel contracts', () => {
  // Moved from the retired second page's shell test: the drawer is now where
  // these panels live, so it owns the guarantee that they stay capable.
  const read = (file: string) => readFileSync(join(__dirname, file), 'utf-8');

  it('exposes branch/version controls and last-good rollback in history', () => {
    const drawer = read('AdvancedDrawer.tsx');
    const history = read('GitHistoryTabPanel.tsx');
    const gitHook = read('../hooks/useGitHistory.ts');

    expect(drawer).toMatch(/gitBranches=\{gitHistory\.gitBranches\}/);
    expect(drawer).toMatch(/onSwitchBranch=\{gitHistory\.handleSwitchBranch\}/);
    expect(drawer).toMatch(/onMergeBranch=\{gitHistory\.handleMergeBranch\}/);
    for (const label of ['Branch and version', 'Active branch', 'Compare with main', 'Merge other branch', 'Last good', 'Rollback']) {
      expect(history).toContain(label);
    }
    for (const route of ['branches', 'checkout', 'diff\\?', 'merge', 'git\\/revert']) {
      expect(gitHook).toMatch(new RegExp(`/project/\\$\\{encodeURIComponent\\(projectId\\)\\}/${route}`));
    }
  });

  it('surfaces first-party published-app analytics in project settings', () => {
    const settings = read('ProjectSettingsPanel.tsx');
    expect(settings).toMatch(/api\.publishedAnalytics\.summaryForProject/);
    for (const label of ['First-party analytics', 'cookie-free', 'Top pages', 'Referrers', 'Devices']) {
      expect(settings).toContain(label);
    }
  });

  it('goes full width on phones', () => {
    expect(read('AdvancedDrawer.tsx')).toMatch(/size=\{isMobile \? '100%'/);
  });
});
