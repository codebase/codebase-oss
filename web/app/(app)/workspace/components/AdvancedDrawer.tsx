'use client';

import { authedBackendFetch } from '@/lib/backendAuth';
/**
 * Shared builder tools: docked beside the preview on desktop, in a drawer
 * on compact screens. Both presentations read the same WorkspaceContext
 * and retain file selection and unsaved edits in this component.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Drawer, Tabs } from '@mantine/core';
import { IconFolderCode, IconGitBranch, IconMessage2, IconSettings, IconTerminal2 } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { useBreakpoint } from '@/lib/hooks';
import type { ColorScheme, FileInfo } from '../types';
import { getBackendHttpBase } from '../utils';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { FilesTabPanel } from './FilesTabPanel';
import { LogsTabPanel } from './LogsTabPanel';
import { GitHistoryTabPanel } from './GitHistoryTabPanel';
import { PromptHistoryPanel } from './PromptHistoryPanel';
import { ProjectSettingsPanel } from './ProjectSettingsPanel';
import { DesktopWorkbench } from './DesktopWorkbench';

export type AdvancedDrawerTab = 'chat' | 'preview' | 'files' | 'plan' | 'logs' | 'prompts' | 'history' | 'settings' | 'database' | 'arcade' | 'debug' | 'peer-chat' | 'tasks';

export const ADVANCED_DRAWER_TABS: readonly AdvancedDrawerTab[] = ['chat', 'preview', 'files', 'plan', 'logs', 'prompts', 'history', 'settings', 'database', 'arcade', 'debug', 'peer-chat', 'tasks'];

export function isAdvancedDrawerTab(value: unknown): value is AdvancedDrawerTab {
  return typeof value === 'string' && (ADVANCED_DRAWER_TABS as readonly string[]).includes(value);
}

/** The panel palette the Advanced page used, so the panels look the same here. */
export function workspaceColors(isDark: boolean): ColorScheme {
  return {
    pageBg: isDark ? '#060010' : '#eef0f4',
    panelBg: isDark ? 'rgba(8, 8, 12, 0.85)' : 'rgba(248, 249, 252, 0.95)',
    cardBg: isDark ? 'rgba(20, 20, 28, 0.7)' : 'rgba(235, 237, 242, 0.9)',
    border: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.12)',
    borderStrong: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.18)',
    text: isDark ? '#e5e5e5' : '#111118',
    textMuted: isDark ? '#737373' : '#6b7280',
    textSecondary: isDark ? '#a3a3a3' : '#374151',
    accent: isDark ? '#3b82f6' : '#2563eb',
    accentMuted: isDark ? 'rgba(17, 17, 30, 0.8)' : '#dbeafe',
    accentBorder: isDark ? '#1a2a40' : '#93c5fd',
  };
}

export interface AdvancedDrawerProps {
  opened: boolean;
  onClose: () => void;
  tab: AdvancedDrawerTab;
  onTabChange: (tab: AdvancedDrawerTab) => void;
  isDark: boolean;
  /**
   * Puts text into the prompt bar — a file edit request, an error to fix —
   * and closes the drawer so the user lands on the composer.
   */
  onPrefillPrompt: (text: string) => void;
  /** Keep a preserved attempt from its diff view. */
  onKeepAttempt?: (ref: string) => void;
  presentation?: 'drawer' | 'panel';
  fileFocusRequest?: { path: string; revision: number };
  children?: ReactNode;
}

export function AdvancedDrawer({ opened, onClose, tab, onTabChange, isDark, onPrefillPrompt, onKeepAttempt, presentation = 'drawer', fileFocusRequest, children }: AdvancedDrawerProps) {
  const t = useTranslations('workspace');
  const { isMobile } = useBreakpoint();
  const { files, setFiles, projectId, buildState, gitHistory, userProfile, messages } = useWorkspace();
  const { buildLog, isGenerating, currentProgressStep, attemptDiff } = buildState;
  const { refreshCommits } = gitHistory;
  const colors = workspaceColors(isDark);

  // Selection state the Advanced page owned for its Files tab.
  const [selectedFile, setSelectedFile] = useState<FileInfo | null>(null);
  const [hoveredFilePath, setHoveredFilePath] = useState<string | null>(null);
  const [modifiedFiles, setModifiedFiles] = useState<Map<string, string>>(new Map());

  const handleRefreshFiles = useCallback(async () => {
    if (!projectId) return;
    try {
      const base = getBackendHttpBase();
      const resp = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/files`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (Array.isArray(data.files)) setFiles(data.files);
    } catch (err) {
      console.error('Failed to refresh files:', err);
    }
  }, [projectId, setFiles]);

  // The file tree is only as fresh as the last build event; opening the
  // drawer on Files re-reads the disk so a cloned scaffold shows up before
  // the model has touched anything. History re-reads commits the same way.
  useEffect(() => {
    if (!opened || !projectId) return;
    if (tab === 'files') void handleRefreshFiles();
    if (tab === 'history') void refreshCommits();
  }, [opened, tab, projectId, handleRefreshFiles, refreshCommits]);

  const handleFileSelect = useCallback((file: FileInfo) => {
    if (file.type === 'folder') return;
    setSelectedFile(file);
  }, []);

  const handleFileClose = useCallback(() => setSelectedFile(null), []);
  useEffect(() => {
    if (!fileFocusRequest) return;
    handleFileSelect({ path: fileFocusRequest.path, name: fileFocusRequest.path.split('/').pop()!, type: 'file' });
  }, [fileFocusRequest, handleFileSelect]);

  const handleFileSuggest = useCallback((file: FileInfo, content: string) => {
    // Save first so the model reads what the user sees in the editor.
    if (projectId && content) {
      const base = getBackendHttpBase();
      authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/write-file`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: file.path, content }),
      }).catch((err) => console.error('Failed to save before suggest:', err));
    }
    // A file edit is a follow-up scoped to that file (product audit B4).
    onPrefillPrompt(`Change ${file.path}: `);
  }, [projectId, onPrefillPrompt]);

  const handleFileContentUpdate = useCallback((filePath: string, content: string) => {
    setFiles((prev) => prev.map((item) => (item.path === filePath ? { ...item, content } : item)));
  }, [setFiles]);

  const handleSendLogToChat = useCallback((text: string) => {
    onPrefillPrompt(`Fix this error:\n${text}`);
  }, [onPrefillPrompt]);

  const filePanel = <FilesTabPanel
          files={files}
          selectedFile={selectedFile}
          hoveredFilePath={hoveredFilePath}
          isDark={isDark}
          colors={colors}
          projectId={projectId}
          modifiedFiles={modifiedFiles}
          onModifiedFilesChange={setModifiedFiles}
          onFileSelect={handleFileSelect}
          onFileClose={handleFileClose}
          onHoverFile={setHoveredFilePath}
          onSuggest={handleFileSuggest}
          onFileContentUpdate={handleFileContentUpdate}
          onFilesChanged={handleRefreshFiles}
        />;
  const logPanel = <LogsTabPanel
          buildLog={buildLog}
          isGenerating={isGenerating}
          colors={colors}
          currentProgressStep={currentProgressStep}
          onSendToChat={handleSendLogToChat}
        />;
  const promptPanel = <PromptHistoryPanel messages={messages} colors={colors} onReuse={onPrefillPrompt} />;
  const historyPanel = <GitHistoryTabPanel
            projectId={projectId}
            gitCommits={gitHistory.gitCommits}
            gitBranches={gitHistory.gitBranches}
            currentBranch={gitHistory.currentBranch}
            branchLoading={gitHistory.branchLoading}
            branchActionLoading={gitHistory.branchActionLoading}
            branchDiff={gitHistory.branchDiff}
            branchDiffLoading={gitHistory.branchDiffLoading}
            gitExpandedCommit={gitHistory.gitExpandedCommit}
            gitDiffContent={gitHistory.gitDiffContent}
            gitDiffLoading={gitHistory.gitDiffLoading}
            gitReverting={gitHistory.gitReverting}
            isDark={isDark}
            colors={colors}
            onShowDiff={gitHistory.handleShowDiff}
            onRevert={gitHistory.handleRevert}
            onSwitchBranch={gitHistory.handleSwitchBranch}
            onShowBranchDiff={gitHistory.handleShowBranchDiff}
            onMergeBranch={gitHistory.handleMergeBranch}
            onRefreshCommits={gitHistory.refreshCommits}
            onRefreshBranches={gitHistory.refreshBranches}
            attemptDiff={attemptDiff}
            onKeepAttempt={onKeepAttempt}
          />;
  const settingsPanel = <Tabs.Panel value="settings" style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' }}>
          <ProjectSettingsPanel
            projectId={projectId}
            userId={userProfile.userId}
            colors={colors}
            isDark={isDark}
          />
        </Tabs.Panel>;

  if (presentation === 'panel') {
    return <DesktopWorkbench tab={tab} onTabChange={(value) => { if (isAdvancedDrawerTab(value)) onTabChange(value); }} isDark={isDark} preview={children} files={filePanel} settings={settingsPanel} logs={logPanel} history={historyPanel} prompts={promptPanel} />;
  }

  const compactTab = ['files', 'logs', 'prompts', 'history', 'settings'].includes(tab) ? tab : 'files';

  return (
    <><Drawer
      data-testid="advanced-drawer"
      opened={opened}
      onClose={onClose}
      position="right"
      size={isMobile ? '100%' : 'min(760px, 60vw)'}
      padding={0}
      title={t('easy.toolbar.advanced')}
      styles={{
        content: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.panelBg },
        header: { backgroundColor: colors.panelBg, borderBottom: `1px solid ${colors.border}`, minHeight: 44, paddingLeft: 14, paddingRight: 10 },
        title: { fontSize: 13, fontWeight: 600, color: colors.textSecondary },
        body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: 0 },
      }}
    >
      <Tabs value={compactTab} onChange={(value) => { if (isAdvancedDrawerTab(value)) onTabChange(value); }} keepMounted={false} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <Tabs.List grow={isMobile} style={{ flexShrink: 0, flexWrap: 'nowrap', overflowX: 'auto', borderBottom: `1px solid ${colors.border}` }}>
          <Tabs.Tab value="files" leftSection={<IconFolderCode size={14} />}>{t('tabBar.files')}</Tabs.Tab>
          <Tabs.Tab value="logs" leftSection={<IconTerminal2 size={14} />}>{t('bottomPanel.logs')}</Tabs.Tab>
          <Tabs.Tab value="prompts" leftSection={<IconMessage2 size={14} />}>{t('bottomPanel.prompts')}</Tabs.Tab>
          <Tabs.Tab value="history" leftSection={<IconGitBranch size={14} />}>{t('bottomPanel.history')}</Tabs.Tab>
          <Tabs.Tab value="settings" leftSection={<IconSettings size={14} />}>{t('tabBar.settings')}</Tabs.Tab>
        </Tabs.List>
        {filePanel}
        {logPanel}
        <Tabs.Panel value="prompts" style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>{promptPanel}</Tabs.Panel>
        <Tabs.Panel value="history" style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>{historyPanel}</Tabs.Panel>
        {settingsPanel}
      </Tabs>
    </Drawer>{children}</>
  );
}
