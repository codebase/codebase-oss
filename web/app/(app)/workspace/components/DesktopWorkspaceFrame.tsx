'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ActionIcon, Tooltip } from '@mantine/core';
import { IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand } from '@tabler/icons-react';
import { WorkspaceSplit } from './WorkspaceSplit';

export function DesktopWorkspaceFrame({ desktop, conversation, composer, children, focusRequest = 0 }: {
  desktop: boolean;
  conversation: ReactNode;
  composer: ReactNode;
  children: ReactNode;
  focusRequest?: number;
}) {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { setCollapsed(false); }, [focusRequest]);
  if (!desktop) return <>{children}</>;
  const label = collapsed ? 'Expand conversation' : 'Collapse conversation';
  return <WorkspaceSplit label="Resize conversation" collapsed={collapsed} first={
    <aside className={`workspace-chat-panel${collapsed ? ' workspace-chat-panel--collapsed' : ''}`} aria-label="Build conversation">
      <header className="workspace-chat-header">
        {!collapsed && <strong>Chat</strong>}
        <Tooltip label={label}><ActionIcon aria-label={label} aria-expanded={!collapsed} variant="subtle" onClick={() => setCollapsed((value) => !value)}>{collapsed ? <IconLayoutSidebarLeftExpand size={17} /> : <IconLayoutSidebarLeftCollapse size={17} />}</ActionIcon></Tooltip>
      </header>
      <div className="workspace-chat-content" hidden={collapsed}>
        {conversation}
        <div className="workspace-docked-composer">{composer}</div>
      </div>
    </aside>
  } second={children} />;
}
