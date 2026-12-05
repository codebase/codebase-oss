'use client';

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActionIcon, Button, Tabs, Textarea, Tooltip } from '@mantine/core';
import { IconBug, IconChevronDown, IconChevronUp, IconClipboardList, IconCode, IconDatabase, IconDeviceGamepad2, IconFolderCode, IconGitBranch, IconListCheck, IconMessage2, IconSend, IconSettings, IconTerminal2 } from '@tabler/icons-react';
import DOMPurify from 'isomorphic-dompurify';
import dynamic from 'next/dynamic';
import { debugStore } from '@/lib/debug/debugStore';
import { DebugEntriesView } from '@/components/debug/DebugEntriesView';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { renderChatMarkdown } from '../utils';
import { WorkspaceSplit } from './WorkspaceSplit';

const TrailbaseDataExplorer = dynamic(() => import('../[id]/admin/data/TrailbaseDataExplorer'), { ssr: false });

const mainTabs = [
  ['preview', 'Build', IconCode], ['files', 'Files', IconFolderCode],
  ['plan', 'Plan', IconClipboardList], ['settings', 'Settings', IconSettings],
  ['database', 'Database', IconDatabase], ['arcade', 'Arcade', IconDeviceGamepad2],
] as const;
const dockTabs = [
  ['logs', 'Logs', IconTerminal2], ['history', 'History', IconGitBranch],
  ['debug', 'Debug', IconBug], ['peer-chat', 'Chat', IconMessage2],
  ['tasks', 'Tasks', IconListCheck], ['prompts', 'Prompts', IconClipboardList],
] as const;

export function DesktopWorkbench({ tab, onTabChange, isDark, preview, files, settings, logs, history, prompts }: {
  tab: string;
  onTabChange: (tab: string) => void;
  isDark: boolean;
  preview: ReactNode;
  files: ReactNode;
  settings: ReactNode;
  logs: ReactNode;
  history: ReactNode;
  prompts: ReactNode;
}) {
  const { planMarkdown, planLoading, urlProjectUuid, appName, buildState, buildTasks, presence, websocket, preview: previewState } = useWorkspace();
  const [main, setMain] = useState('preview');
  const [dock, setDock] = useState('logs');
  const [collapsed, setCollapsed] = useState(true);
  const [chatText, setChatText] = useState('');
  const debug = useSyncExternalStore(debugStore.subscribe, debugStore.getSnapshot, debugStore.getServerSnapshot);
  const [focusedDebugId, setFocusedDebugId] = useState<string | null>(null);
  const previewEntries = useMemo(() => previewState.previewErrors.map((error, index) => ({
    id: `preview-${urlProjectUuid}-${index}`,
    timestamp: Date.now(),
    level: 'error' as const,
    title: error.type || 'Preview error',
    message: error.message,
    source: `${error.source}:${error.line}:${error.col}`,
  })), [previewState.previewErrors, urlProjectUuid]);
  const activeMain = mainTabs.some(([value]) => value === tab) ? tab : main;
  const activeDock = dockTabs.some(([value]) => value === tab) ? tab : dock;

  useEffect(() => {
    if (mainTabs.some(([value]) => value === tab)) setMain(tab);
    if (dockTabs.some(([value]) => value === tab)) { setDock(tab); setCollapsed(false); }
  }, [tab]);

  const sendChat = () => {
    const content = chatText.trim();
    if (content && websocket.safeSend({ type: 'peer-chat', content })) setChatText('');
  };

  const mainPanel = <Tabs value={activeMain} onChange={(value) => { if (value) onTabChange(value); }} className="workspace-main-tabs" keepMounted={false}>
    <header className="workspace-workbench-header">
      <span className="workspace-project-name" title={appName || 'New project'}>{appName || 'New project'}</span>
      <Tabs.List aria-label="Project tools">
        {mainTabs.map(([value, label, Icon]) => <Tabs.Tab key={value} value={value} leftSection={<Icon size={14} />}>{label}</Tabs.Tab>)}
      </Tabs.List>
    </header>
    {/* The running preview stays mounted when a tool is selected. */}
    <Tabs.Panel value="preview" keepMounted className="workspace-main-panel">{preview}</Tabs.Panel>
    {files}
    <Tabs.Panel value="plan" className="workspace-main-panel workspace-plan-panel">
      {planLoading ? <p>Generating plan...</p> : planMarkdown ? <div className="chat-markdown" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(renderChatMarkdown(planMarkdown, isDark)) }} /> : <p className="workspace-tool-empty">No plan yet.</p>}
      {planMarkdown && <Button size="xs" variant="subtle" onClick={() => onTabChange('preview')}>Back to build</Button>}
    </Tabs.Panel>
    {settings}
    <Tabs.Panel value="database" className="workspace-main-panel">
      {urlProjectUuid ? <TrailbaseDataExplorer workspaceId={urlProjectUuid} embedded /> : <p className="workspace-tool-empty">No project database.</p>}
    </Tabs.Panel>
    <Tabs.Panel value="arcade" className="workspace-main-panel">
      <iframe title="Arcade" src="/arcade/index.html" className="workspace-arcade" />
    </Tabs.Panel>
  </Tabs>;

  const dockPanel = <section className="workspace-bottom-dock" aria-label="Build activity">
    <Tabs value={activeDock} onChange={(value) => { if (value) { setCollapsed(false); onTabChange(value); } }} keepMounted={false}>
      <div className="workspace-dock-header">
        <Tabs.List aria-label="Build activity tools">
          {dockTabs.map(([value, label, Icon]) => <Tabs.Tab key={value} value={value} onClick={() => setCollapsed(false)} leftSection={<Icon size={13} />}>{label}{value === 'logs' && buildState.buildLog.length > 0 ? ` (${buildState.buildLog.length})` : ''}</Tabs.Tab>)}
        </Tabs.List>
        <Tooltip label={collapsed ? 'Expand activity' : 'Collapse activity'}><ActionIcon aria-label={collapsed ? 'Expand activity' : 'Collapse activity'} aria-expanded={!collapsed} variant="subtle" onClick={() => setCollapsed((value) => !value)}>{collapsed ? <IconChevronUp size={15} /> : <IconChevronDown size={15} />}</ActionIcon></Tooltip>
      </div>
      <div className="workspace-dock-content" hidden={collapsed}>
        {logs}
        <Tabs.Panel value="history" className="workspace-dock-panel">{history}</Tabs.Panel>
        <Tabs.Panel value="prompts" className="workspace-dock-panel">{prompts}</Tabs.Panel>
        <Tabs.Panel value="debug" className="workspace-dock-panel">
          <DebugEntriesView entries={[...previewEntries, ...debug.entries]} focusedEntryId={focusedDebugId} onFocus={setFocusedDebugId} onClear={debugStore.clear} />
        </Tabs.Panel>
        <Tabs.Panel value="peer-chat" className="workspace-dock-panel">
          <div className="workspace-peer-messages" role="log" aria-label="Team messages">
            {presence.peerMessages.length ? presence.peerMessages.map((message, index) => <div key={`${message.timestamp}-${index}`}><strong>{message.displayName}</strong><p>{message.content}</p></div>) : <p className="workspace-tool-empty">No team messages yet.</p>}
          </div>
          <form className="workspace-peer-compose" onSubmit={(event) => { event.preventDefault(); sendChat(); }}>
            <Textarea aria-label="Message collaborators" placeholder="Message collaborators" value={chatText} onChange={(event) => setChatText(event.currentTarget.value)} minRows={1} maxRows={3} autosize />
            <Tooltip label="Send message"><ActionIcon type="submit" aria-label="Send message" disabled={!websocket.connected || !chatText.trim()}><IconSend size={16} /></ActionIcon></Tooltip>
          </form>
        </Tabs.Panel>
        <Tabs.Panel value="tasks" className="workspace-dock-panel workspace-task-list">
          {!buildTasks.tasks.length && !presence.tasks.length && <p className="workspace-tool-empty">No tasks yet.</p>}
          {buildTasks.tasks.filter((task) => task.status !== 'deleted').map((task) => <div key={task.id} data-status={task.status}><span>{task.status.replaceAll('_', ' ')}</span><strong>{task.subject}</strong>{task.description && <p>{task.description}</p>}</div>)}
          {presence.tasks.map((task, index) => <div key={task.taskId || index}><span>{task.status}</span><strong>{task.title}</strong>{task.description && <p>{task.description}</p>}</div>)}
        </Tabs.Panel>
      </div>
    </Tabs>
  </section>;

  return <section className="workspace-workbench" aria-label="Desktop workbench" data-testid="desktop-build-panel">
    <WorkspaceSplit vertical initial={70} collapsed={collapsed} label="Resize build activity" first={mainPanel} second={dockPanel} />
  </section>;
}
