// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import messages from '@/i18n/messages/en.json';
import { LiveBuildingView, getVisibleBuildFileCount } from './LiveBuildingView';
import { workspaceColors } from './AdvancedDrawer';
import type { BuildTask } from '../hooks/useBuildTasks';
import type { BuildLogEntry } from '../types';

afterEach(cleanup);
beforeAll(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterAll(() => vi.unstubAllGlobals());
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="build-file-map">File map canvas</div> }));
const showActivity = () => fireEvent.click(screen.getByRole('radio', { name: 'Activity' }));
const task: BuildTask = { id: 'task-1', subject: 'Add streak tracking', description: 'Save daily completions', activeForm: 'Implementing streak storage', status: 'in_progress', createdAt: 1, updatedAt: 2 };
const log: BuildLogEntry[] = [{ id: 'log-1', time: new Date().toISOString(), type: 'tool', text: 'Writing src/App.tsx', status: 'running' }];

function view(props: Partial<React.ComponentProps<typeof LiveBuildingView>> = {}) {
  return <MantineProvider><NextIntlClientProvider locale="en" messages={messages}>
    <LiveBuildingView colors={workspaceColors(true)} isDark currentProgressStep="Writing src/App.tsx" buildLog={log} isGenerating {...props} />
  </NextIntlClientProvider></MantineProvider>;
}

describe('restored desktop live-building view', () => {
  it('shows concrete model activity, task progress, file/error counts and credits', () => {
    render(view({ tasks: [task], activeTask: task, creditsSpent: 7, projectFileCount: 4 }));
    expect(screen.getByTestId('build-status-bar')).toHaveTextContent('Writing src/App.tsx');
    expect(screen.getByTestId('build-status-bar')).toHaveTextContent('4 files · 0 errors · 7 cr');
    expect(screen.getByText('Implementing streak storage')).toBeInTheDocument();
    expect(screen.getByText('Add streak tracking')).toBeInTheDocument();
    expect(screen.getByText('Tasks (0/1)')).toBeInTheDocument();
    expect(screen.getByText('Activity')).toBeInTheDocument();
    expect(screen.queryByText(/\d+%/)).not.toBeInTheDocument();
  });

  it('renders streaming narration from existing session events as text, not HTML', () => {
    render(view({ narratorMessages: [{ id: 'n1', text: '<img src=x onerror=alert(1)> Saving habits', ts: 1, role: 'narrator', status: 'streaming' }] }));
    showActivity();
    expect(screen.getByText('<img src=x onerror=alert(1)> Saving habits')).toBeInTheDocument();
    expect(document.querySelector('img[src=x]')).toBeNull();
  });

  it('keeps concrete tool events visible when narration has not arrived', () => {
    render(view({ narratorMessages: [], latestNarration: 'Adding persistence' }));
    showActivity();
    expect(screen.getByRole('log', { name: 'Live build activity' })).toHaveTextContent('Writing src/App.tsx');
    expect(screen.getByText('Adding persistence')).toBeInTheDocument();
  });

  it('does not invent a task checklist before task events arrive', () => {
    render(view({ tasks: [] }));
    showActivity();
    expect(screen.queryByText('Implementing streak storage')).not.toBeInTheDocument();
    expect(screen.getByRole('log', { name: 'Live build activity' })).toBeInTheDocument();
  });

  it('keeps the right activity feed concrete instead of echoing left-pane narration', () => {
    render(view({ buildLog: [...log, { id: 'narration-log', time: '', type: 'info', status: 'narration', text: 'Adding daily streaks.' }] }));
    showActivity();
    expect(screen.getByRole('log', { name: 'Live build activity' })).toHaveTextContent('Writing src/App.tsx');
    expect(screen.queryByText('Adding daily streaks.')).not.toBeInTheDocument();
  });

  it('does not present a pending task as executing', () => {
    const pending = { ...task, status: 'pending' as const };
    render(view({ tasks: [pending], activeTask: pending }));
    expect(screen.getByText('Add streak tracking')).toBeInTheDocument();
    expect(screen.queryByText('Implementing streak storage')).not.toBeInTheDocument();
  });

  it('uses final narration rather than an incomplete streaming prefix', () => {
    render(view({ narratorMessages: [{ id: 'n1', text: 'Finished saving habits.', ts: 1, role: 'narrator', status: 'final', chunks: [{ key: 'c1', text: 'Finished saving' }] }] }));
    showActivity();
    expect(screen.getByText('Finished saving habits.')).toBeInTheDocument();
  });

  it.each(['failed', 'aborted', 'rolled-back'] as const)('never reports %s as complete', (buildOutcome) => {
    render(view({ isGenerating: false, buildCompleted: true, buildOutcome }));
    expect(screen.getByTestId('build-status-bar')).not.toHaveTextContent('Build complete');
  });

  it('counts real project files without double-counting repeated file events', () => {
    const files: BuildLogEntry[] = [0, 1].map(id => ({ id: String(id), type: 'file', text: 'src/App.tsx', time: '' }));
    expect(getVisibleBuildFileCount(files, 4)).toBe(4);
    expect(getVisibleBuildFileCount(files, 0)).toBe(1);
  });

  it('starts on the map and retains an explicit Activity view', () => {
    render(view());
    expect(screen.getByTestId('build-file-map')).toBeInTheDocument();
    showActivity();
    expect(screen.queryByTestId('build-file-map')).not.toBeInTheDocument();
    expect(screen.getByRole('log', { name: 'Live build activity' })).toHaveTextContent('Writing src/App.tsx');
  });

  it('mounts the detailed view only on desktop and preserves compact orb rendering', () => {
    const source = readFileSync(join(__dirname, 'WorkspacePage.tsx'), 'utf8');
    expect(source).toMatch(/\) : desktopWorkspace \? \(\s*<div data-testid="desktop-live-build"/);
    expect(source).toContain('narratorMessages={workspace.buildNarrator.messages}');
    expect(source).toMatch(/conversation=\{<WorkspaceConversation[^>]+narratorMessages=\{workspace\.buildNarrator\.messages\}/);
    expect(source.slice(source.indexOf('<LiveBuildingView'), source.indexOf('/>', source.indexOf('<LiveBuildingView')))).not.toContain('narratorMessages=');
    expect(source).toContain('setShowBuildActivity(desktopWorkspace)');
    expect(source).toContain('<ProgressOrb');
  });
});
