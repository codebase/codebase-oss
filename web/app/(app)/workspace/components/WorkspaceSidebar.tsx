'use client';

import { useState, useMemo } from 'react';
import {
  UnstyledButton,
  Tooltip,
  HoverCard,
  ScrollArea,
  Collapse,
  Divider,
  Text,
  Menu,
  Modal,
  TextInput,
  Button,
  Alert,
  useMantineColorScheme,
} from '@mantine/core';
import {
  IconHome,
  IconHammer,
  IconPhoto,  IconSearch,
  IconPlus,
  IconStar,
  IconHistory,
  IconFolder,
  IconChevronLeft,
  IconChevronRight,
  IconChevronDown,
  IconBox,
  IconSparkles,
  IconRefresh,
  IconGift,
  IconSettings,
  IconUser,
  IconBolt,
  IconCoin,
  IconShield,
  IconBrandGithub,
  IconAlertTriangle,
} from '@tabler/icons-react';
import { useRouter, usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { spotlight } from '@mantine/spotlight';
import { useQuery, useConvexAuth } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { useSession } from 'next-auth/react';
import { CreditBalanceChip } from '@/components/billing/CreditBalanceChip';
import { getOrCreateAnonId } from '../utils';
const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || '0.0.0';

interface WorkspaceSidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  onNewChat?: () => void;
  /** Whether the backend WebSocket is connected */
  backendConnected?: boolean;
  /** Current project metadata for "Current Project" section */
  currentProjectId?: string | null;
  currentProjectName?: string;
  /** UUID for navigating to the current project's workspace */
  currentProjectUuid?: string;
  isGenerating?: boolean;
  /** Manual reconnect callback */
  onReconnect?: () => void;
  /** Number of failed reconnect attempts */
  retryCount?: number;
  /** Whether auto-reconnect has paused (after 3 fails) */
  autoReconnectPaused?: boolean;
  /** Optional className applied to the root container (e.g. for translucent overlay) */
  className?: string;
  /** Disable live Convex/backend reads for static public marketing pages. */
  liveData?: boolean;
}

/* Pulsing animation for build indicator */
const pulseKeyframes = `
@keyframes sidebarBuildPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
`;

interface CurrentProjectProps {
  isDark: boolean;
  currentProjectId?: string | null;
  currentProjectName?: string;
  currentProjectUuid?: string;
  isGenerating: boolean;
}

/**
 * Opening the current project means "show me the build": switch to the chat tab
 * when we are already inside the workspace, otherwise route to it by uuid.
 */
function useOpenCurrentProject(currentProjectUuid?: string) {
  const router = useRouter();
  return () => {
    const chatTab = document.querySelector('[data-value="chat"]') as HTMLElement | null;
    if (chatTab) {
      chatTab.click();
    } else if (currentProjectUuid) {
      router.push(`/workspace/${currentProjectUuid}`);
    } else {
      router.push('/workspace');
    }
  };
}

/**
 * Expanded "Current Project" row. Shared by the live and static sidebars so the
 * marketing shell cannot drift from the app shell — the two used to differ only
 * because the static twin had no such section at all.
 */
function CurrentProjectRow({
  isDark, currentProjectId, currentProjectName, currentProjectUuid, isGenerating,
}: CurrentProjectProps) {
  const t = useTranslations('appShell.sidebar');
  const open = useOpenCurrentProject(currentProjectUuid);
  if (!currentProjectId) return null;

  return (
    <>
      <Text size="xs" c="dimmed" fw={600} px={12} py={4} style={{ textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 10 }}>
        {t('currentProject')}
      </Text>
      <UnstyledButton
        data-testid="current-project-item"
        onClick={open}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          height: 32,
          padding: '0 12px',
          borderRadius: 6,
          backgroundColor: isDark ? 'rgba(59,130,246,0.08)' : 'rgba(37,99,235,0.05)',
          color: isDark ? '#60a5fa' : '#2563eb',
          fontSize: 13,
          fontWeight: 500,
          transition: 'all 0.12s ease',
        }}
        onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
          e.currentTarget.style.backgroundColor = isDark ? 'rgba(59,130,246,0.15)' : 'rgba(37,99,235,0.1)';
        }}
        onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
          e.currentTarget.style.backgroundColor = isDark ? 'rgba(59,130,246,0.08)' : 'rgba(37,99,235,0.05)';
        }}
      >
        {/* Pulsing build indicator */}
        <div
          data-testid="build-indicator"
          style={{
            width: 8,
            height: 8,
            borderRadius: '50%',
            backgroundColor: isGenerating ? '#3b82f6' : '#22c55e',
            flexShrink: 0,
            animation: isGenerating ? 'sidebarBuildPulse 1.5s ease-in-out infinite' : 'none',
          }}
        />
        <Text size="xs" truncate style={{ flex: 1 }}>{currentProjectName || t('untitled')}</Text>
        {isGenerating && (
          <Text size="10px" c="dimmed" style={{ flexShrink: 0, fontStyle: 'italic' }}>{t('building')}</Text>
        )}
      </UnstyledButton>
    </>
  );
}

/** Collapsed-rail twin of {@link CurrentProjectRow} — indicator dot only. */
function CurrentProjectRail({
  isDark, currentProjectId, currentProjectName, currentProjectUuid, isGenerating,
}: CurrentProjectProps) {
  const t = useTranslations('appShell.sidebar');
  const open = useOpenCurrentProject(currentProjectUuid);
  if (!currentProjectId) return null;

  const label = `${currentProjectName || t('currentProject')}${isGenerating ? ` (${t('building')})` : ''}`;

  return (
    <Tooltip label={label} position="right" withArrow>
      <UnstyledButton
        data-testid="current-project-collapsed"
        aria-label={label}
        onClick={open}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '100%',
          height: 32,
          borderRadius: 6,
          color: isDark ? '#60a5fa' : '#2563eb',
          transition: 'all 0.15s ease',
        }}
        onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
          e.currentTarget.style.backgroundColor = isDark ? 'rgba(59,130,246,0.12)' : 'rgba(37,99,235,0.14)';
        }}
        onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
          e.currentTarget.style.backgroundColor = 'transparent';
        }}
      >
        <div style={{
          width: 10,
          height: 10,
          borderRadius: '50%',
          backgroundColor: isGenerating ? '#3b82f6' : '#22c55e',
          animation: isGenerating ? 'sidebarBuildPulse 1.5s ease-in-out infinite' : 'none',
        }} />
      </UnstyledButton>
    </Tooltip>
  );
}

/**
 * Workspace-aware sidebar — renders as a slim icon rail by default,
 * collapsible to full width to access navigation, favorites, recent chats.
 */
export function WorkspaceSidebar({
  liveData = true,
  ...props
}: WorkspaceSidebarProps) {
  if (!liveData) return <StaticWorkspaceSidebar {...props} />;
  return <WorkspaceSidebarLive {...props} liveData={liveData} />;
}

/**
 * Convex-free twin of WorkspaceSidebarLive for static marketing/legal routes
 * (terms, privacy, …) that are intentionally kept out of Convex.
 * Mirrors the live shell exactly — same chrome, Home header, nav, Current
 * Project, Settings, and connection footer — but Favorites/Recent
 * show empty states since those need live Convex reads. Reuses the live
 * NavItem, BuildNavMenu, CurrentProjectRow/Rail and GitHubImportModal so the
 * two surfaces stay visually identical.
 *
 * Current Project is a prop here exactly as it is on the live twin; the caller
 * (MarketingLayout) supplies it from the persisted snapshot the app shell wrote,
 * which is what lets these routes show it without mounting Convex.
 */
function StaticWorkspaceSidebar({
  collapsed, onToggle, className,
  currentProjectId, currentProjectName, currentProjectUuid, isGenerating = false,
}: WorkspaceSidebarProps) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('appShell.sidebar');
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const { data: authSession } = useSession();
  const sidebarWidth = collapsed ? 48 : 240;

  const [githubImportOpen, setGithubImportOpen] = useState(false);
  const [favoritesOpen, setFavoritesOpen] = useState(true);
  const [recentsOpen, setRecentsOpen] = useState(true);

  const navItems = [
    { icon: IconHammer, label: t('nav.build'), href: '/workspace' },
    { icon: IconFolder, label: t('nav.projects'), href: '/projects' },
    { icon: IconPhoto, label: t('community.gallery'), href: '/gallery' },
    { icon: IconSparkles, label: t('community.skills'), href: '/skills' },
    { icon: IconBox, label: t('nav.frameworks'), href: '/frameworks' },
  ];

  const sectionHeader = (label: string, open: boolean, onClick: () => void) => (
    <UnstyledButton
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 6, width: '100%',
        padding: '6px 12px', borderRadius: 6,
        color: isDark ? '#777' : '#5c6370',
        fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5,
      }}
    >
      <IconChevronDown size={12} style={{ transform: open ? 'rotate(0deg)' : 'rotate(-90deg)', transition: 'transform 0.15s ease', flexShrink: 0 }} />
      <Text size="xs" style={{ flex: 1 }}>{label}</Text>
    </UnstyledButton>
  );

  const emptyRow = (icon: React.ReactNode, label: string) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 12px', opacity: 0.5 }}>
      {icon}
      <Text size="xs" c="dimmed">{label}</Text>
    </div>
  );

  return (
    <div style={{ display: 'contents' }}>
    <div
      className={className}
      style={{
        width: sidebarWidth,
        minWidth: sidebarWidth,
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: isDark ? 'rgba(8, 8, 12, 0.88)' : 'rgba(241, 243, 248, 0.97)',
        backdropFilter: 'blur(16px) saturate(1.2)',
        WebkitBackdropFilter: 'blur(16px) saturate(1.2)',
        borderRight: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.12)'}`,
        transition: 'width 0.2s ease, min-width 0.2s ease',
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      {/* Home + Collapse toggle — height matches main header (42px) */}
      {!collapsed ? (
        <div style={{ padding: '5px 10px', display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, height: 42, boxSizing: 'border-box', borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'}` }}>
          <UnstyledButton
            onClick={() => router.push('/')}
            style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, height: 32, borderRadius: 6, backgroundColor: isDark ? 'rgba(59,130,246,0.15)' : 'rgba(37,99,235,0.14)', color: isDark ? '#60a5fa' : '#2563eb', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}
          >
            <IconHome size={14} />
            <span>{t('nav.home')}</span>
          </UnstyledButton>
          <Tooltip label={t('collapseSidebar')} position="right" withArrow>
            <UnstyledButton onClick={onToggle} aria-label={t('collapseSidebar')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 6, color: isDark ? '#777' : '#5c6370', cursor: 'pointer', flexShrink: 0 }}>
              <IconChevronLeft size={16} />
            </UnstyledButton>
          </Tooltip>
        </div>
      ) : (
        <div style={{ padding: '6px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, flexShrink: 0, borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'}` }}>
          <Tooltip label={t('expandSidebar')} position="right" withArrow>
            <UnstyledButton onClick={onToggle} aria-label={t('expandSidebar')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: 32, borderRadius: 6, color: isDark ? '#777' : '#5c6370', cursor: 'pointer' }}>
              <IconChevronRight size={16} />
            </UnstyledButton>
          </Tooltip>
        </div>
      )}

      <div style={{ height: 4, flexShrink: 0 }} />

      {/* Search — opens Spotlight (expanded only; collapsed shows icon in rail) */}
      {!collapsed && (
        <div style={{ padding: '8px 10px 4px' }}>
          <UnstyledButton
            onClick={() => spotlight.open()}
            style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: 32, padding: '0 10px', borderRadius: 6, border: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'}`, color: isDark ? '#555' : '#aaa', fontSize: 13 }}
          >
            <IconSearch size={14} />
            <span>{t('searchPlaceholder')}</span>
            <span style={{ marginLeft: 'auto', fontSize: 10, opacity: 0.5 }}>⌘K</span>
          </UnstyledButton>
        </div>
      )}

      {/* Scrollable nav area */}
      <ScrollArea style={{ flex: 1 }} scrollbarSize={4}>
        <div style={{ padding: collapsed ? '8px 4px' : '8px 6px' }}>
          {collapsed && (
            <Tooltip label={t('searchShortcut')} position="right" withArrow>
              <UnstyledButton onClick={() => spotlight.open()} aria-label={t('searchCommandAria')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: 32, borderRadius: 6, color: isDark ? '#555' : '#aaa' }}>
                <IconSearch size={18} />
              </UnstyledButton>
            </Tooltip>
          )}
          {navItems.map((item, idx) => (
            <div key={item.href}>
              {idx === 0 ? (
                <BuildNavMenu
                  collapsed={collapsed}
                  isDark={isDark}
                  icon={<item.icon size={18} />}
                  label={item.label}
                  onOpenGitHubImport={() => setGithubImportOpen(true)}
                  onOpenWorkspace={() => router.push('/workspace')}
                  onOpenProjects={() => router.push('/projects')}
                />
              ) : (
                <NavItem icon={<item.icon size={18} />} label={item.label} href={item.href} collapsed={collapsed} isDark={isDark} />
              )}
            </div>
          ))}

          {/* ── Current Project (under Build) — same slot as the live sidebar ── */}
          {!collapsed && (
            <CurrentProjectRow
              isDark={isDark}
              currentProjectId={currentProjectId}
              currentProjectName={currentProjectName}
              currentProjectUuid={currentProjectUuid}
              isGenerating={isGenerating}
            />
          )}

          <Divider my={8} color={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'} />

          {/* Collapsed rail indicator — same slot as the live sidebar */}
          {collapsed && (
            <CurrentProjectRail
              isDark={isDark}
              currentProjectId={currentProjectId}
              currentProjectName={currentProjectName}
              currentProjectUuid={currentProjectUuid}
              isGenerating={isGenerating}
            />
          )}

          {/* Favorites — empty for anonymous/static visitors */}
          {!collapsed && (
            <div style={{ marginBottom: 4 }}>
              {sectionHeader(t('sections.favorites'), favoritesOpen, () => setFavoritesOpen((o) => !o))}
              <Collapse in={favoritesOpen}>
                <div style={{ padding: '2px 0' }}>
                  {emptyRow(<IconStar size={12} />, t('empty.favorites'))}
                </div>
              </Collapse>
            </div>
          )}

          {/* Recent Projects — empty without Convex on static routes */}
          {!collapsed && (
            <div style={{ marginBottom: 4 }}>
              {sectionHeader(t('sections.recentProjects'), recentsOpen, () => setRecentsOpen((o) => !o))}
              <Collapse in={recentsOpen}>
                <div style={{ padding: '2px 0' }}>
                  {emptyRow(<IconHistory size={12} />, t('empty.recentProjects'))}
                </div>
              </Collapse>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Account actions */}
      {!collapsed ? (
        <div style={{ padding: '6px 12px', flexShrink: 0, display: 'grid', gap: 4 }}>
          {authSession ? (
            <UnstyledButton onClick={() => router.push('/settings/referrals')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', padding: '6px 10px', borderRadius: 8, backgroundColor: isDark ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.018)', color: isDark ? '#d4d4d4' : '#333' }}>
              <IconGift size={14} />
              <Text size="xs" fw={500}>{t('nav.referrals')}</Text>
            </UnstyledButton>
          ) : null}
          <UnstyledButton onClick={() => router.push('/settings/profile')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', padding: '6px 10px', borderRadius: 8, backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)', color: isDark ? '#d4d4d4' : '#333' }}>
            <IconSettings size={14} />
            <Text size="xs" fw={500}>{t('settings')}</Text>
          </UnstyledButton>
        </div>
      ) : (
        <div style={{ padding: '6px 0', flexShrink: 0, display: 'grid', gap: 4, justifyContent: 'center' }}>
          {authSession ? (
            <Tooltip label={t('nav.referrals')} position="right" withArrow>
              <UnstyledButton onClick={() => router.push('/settings/referrals')} aria-label={t('nav.referrals')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 6, color: isDark ? '#aaa' : '#666' }}>
                <IconGift size={15} />
              </UnstyledButton>
            </Tooltip>
          ) : null}
          <Tooltip label={t('settings')} position="right" withArrow>
            <UnstyledButton onClick={() => router.push('/settings/profile')} aria-label={t('settings')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 6, color: isDark ? '#aaa' : '#666' }}>
              <IconSettings size={15} />
            </UnstyledButton>
          </Tooltip>
        </div>
      )}

      {/* Connection footer — matches the live sidebar's bottom strip */}
      <div style={{ height: 32, boxSizing: 'border-box', borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.12)'}`, backgroundColor: isDark ? 'rgba(20,20,28,0.7)' : 'rgba(235,237,242,0.9)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', flexShrink: 0, display: 'flex', alignItems: 'center', padding: collapsed ? '0 4px' : '0 12px' }}>
        {!collapsed ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
            <div style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: '#22c55e', flexShrink: 0 }} />
            <Text c={isDark ? '#737373' : '#6b7280'} style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              {t('connected')}
            </Text>
            <Text ff="monospace" c={isDark ? '#737373' : '#6b7280'} style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 600, letterSpacing: '0.5px' }}>
              v{APP_VERSION}
            </Text>
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
            <Tooltip label={t('connected')} position="right" withArrow>
              <div style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: '#22c55e', margin: '0 auto' }} />
            </Tooltip>
          </div>
        )}
      </div>
    </div>
    <GitHubImportModal opened={githubImportOpen} onClose={() => setGithubImportOpen(false)} isDark={isDark} router={router} />
    </div>
  );
}

function WorkspaceSidebarLive({
  collapsed, onToggle, backendConnected = true,
  currentProjectId, currentProjectName, currentProjectUuid, isGenerating = false,
  onReconnect, retryCount = 0, autoReconnectPaused = false, className,
}: WorkspaceSidebarProps) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('appShell.sidebar');
  const tSettings = useTranslations('settings.tabs');
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const pathname = usePathname();
  const isOnSettings = pathname?.startsWith('/settings');
  const activeSettingsTab = isOnSettings ? (pathname?.split('/')[2] || 'profile') : null;
  const showReconnectButton = !backendConnected && autoReconnectPaused && Boolean(onReconnect);

  const { data: authSession } = useSession();
  const authenticatedUserId = authSession?.user?.id || authSession?.user?.email;
  const userId = authenticatedUserId || getOrCreateAnonId();

  // GitHub URL import modal — opened from the Build menu (idx 0 NavItem).
  // Closed by submit-success (navigates away) or explicit dismiss.
  const [githubImportOpen, setGithubImportOpen] = useState(false);

  const sidebarWidth = collapsed ? 48 : 240;

  // Live favorites from Convex. The query asserts the caller *is* the supplied
  // user and throws — OwnershipError for an anon id, UnauthenticatedError before
  // Convex holds a token. A NextAuth session arrives first, so gating on it
  // alone still fires the query during that window. Wait for Convex's own auth.
  const { isAuthenticated: convexAuthed } = useConvexAuth();
  const convexFavorites = useQuery(
    api.favorites.list,
    convexAuthed && authenticatedUserId ? { userId: authenticatedUserId } : 'skip',
  );
  const favorites = useMemo(() =>
    (convexFavorites ?? []).map(f => ({
      id: f._id,
      label: f.label,
      type: f.targetType as 'workspace' | 'chat',
    })),
    [convexFavorites]
  );

  // Recent gallery items (for collapsed-rail hover preview).
  const topGallery = useQuery(api.gallery.list, collapsed ? { limit: 8, sort: 'recent' } : 'skip');

  // Recent projects from Convex (latest 8)
  const convexProjects = useQuery(api.projects.listByUser, { userId, limit: 8 });
  const recentProjects = useMemo(() =>
    (convexProjects ?? []).map(p => ({
      projectId: p.projectId,
      name: p.name || p.slug || p.originalPrompt?.slice(0, 40) || t('untitled'),
      uuid: p.uuid,
      sessionId: p.sessionId,
      chats: [] as { chatId: string; title: string; gitBranch: string }[],
    })),
    [convexProjects, t]
  );

  // Sidebar IA — discovery → construction → extension.
  // Gallery and Templates (fork) come first because they're how a new
  // user discovers what's possible. Skills next (agent knowledge) since
  // that drives the build. Frameworks (empty starter code) and Themes
  // (colors + fonts) are picks during construction. Integrations is
  // the extension layer (providers + MCP). Projects + Build sit at the
  // top because they're the user's own work, not platform sections.
  const navItems = [
    { icon: IconHammer, label: t('nav.build'), href: '/workspace' },
    { icon: IconFolder, label: t('nav.projects'), href: '/projects' },
    { icon: IconPhoto, label: t('community.gallery'), href: '/gallery' },
    { icon: IconSparkles, label: t('community.skills'), href: '/skills' },
    { icon: IconBox, label: t('nav.frameworks'), href: '/frameworks' },
  ];

  const [favoritesOpen, setFavoritesOpen] = useState(true);
  const [recentsOpen, setRecentsOpen] = useState(true);

  return (
    <div style={{ display: 'contents' }}>
    <style dangerouslySetInnerHTML={{ __html: pulseKeyframes }} />
    <div
      className={className}
      style={{
        width: sidebarWidth,
        minWidth: sidebarWidth,
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: isDark ? 'rgba(8, 8, 12, 0.88)' : 'rgba(241, 243, 248, 0.97)',
        backdropFilter: 'blur(16px) saturate(1.2)',
        WebkitBackdropFilter: 'blur(16px) saturate(1.2)',
        borderRight: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.12)'}`,
        transition: 'width 0.2s ease, min-width 0.2s ease',
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      {/* New Chat + Collapse toggle — height matches main header (42px) */}
      {!collapsed ? (
        <div
          style={{
            padding: '5px 10px',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexShrink: 0,
            height: 42,
            boxSizing: 'border-box',
            borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'}`,
          }}
        >
          <UnstyledButton
            onClick={() => router.push('/')}
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              height: 32,
              borderRadius: 6,
              backgroundColor: isDark ? 'rgba(59,130,246,0.15)' : 'rgba(37,99,235,0.14)',
              color: isDark ? '#60a5fa' : '#2563eb',
              fontSize: 13,
              fontWeight: 500,
              transition: 'all 0.15s ease',
              cursor: 'pointer',
            }}
            onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.backgroundColor = isDark ? 'rgba(59,130,246,0.25)' : 'rgba(37,99,235,0.22)';
            }}
            onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.backgroundColor = isDark ? 'rgba(59,130,246,0.15)' : 'rgba(37,99,235,0.14)';
            }}
          >
            <IconHome size={14} />
            <span>{t('nav.home')}</span>
          </UnstyledButton>
          <Tooltip label={t('collapseSidebar')} position="right" withArrow>
            <UnstyledButton
              onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                e.preventDefault();
                e.stopPropagation();
                onToggle();
              }}
              aria-label={t('collapseSidebar')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 32,
                height: 32,
                borderRadius: 6,
                color: isDark ? '#777' : '#5c6370',
                transition: 'all 0.15s ease',
                cursor: 'pointer',
                flexShrink: 0,
              }}
              onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)';
                e.currentTarget.style.color = isDark ? '#ccc' : '#333';
              }}
              onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.color = isDark ? '#777' : '#5c6370';
              }}
            >
              <IconChevronLeft size={16} />
            </UnstyledButton>
          </Tooltip>
        </div>
      ) : (
        <div
          style={{
            padding: '6px 0',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 2,
            flexShrink: 0,
            borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'}`,
          }}
        >
          <Tooltip label={t('expandSidebar')} position="right" withArrow>
            <UnstyledButton
              onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                e.preventDefault();
                e.stopPropagation();
                onToggle();
              }}
              aria-label={t('expandSidebar')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '100%',
                height: 32,
                borderRadius: 6,
                color: isDark ? '#777' : '#5c6370',
                transition: 'all 0.15s ease',
                cursor: 'pointer',
              }}
              onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)';
                e.currentTarget.style.color = isDark ? '#ccc' : '#333';
              }}
              onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.color = isDark ? '#777' : '#5c6370';
              }}
            >
              <IconChevronRight size={16} />
            </UnstyledButton>
          </Tooltip>
          {/* Home was here but reads as redundant in the collapsed rail —
              the user lands on the workspace by default and Build is the
              primary entry point. Drop it so the rail reads:
              chevron, Search, Build, Create, Projects, … */}
        </div>
      )}

      {/* 4px breathing room below header border */}
      <div style={{ height: 4, flexShrink: 0 }} />

      {/* Search — opens Spotlight command palette (expanded control; collapsed
          mode renders the icon above the primary nav in the rail) */}
      {!collapsed && (
        <div style={{ padding: '8px 10px 4px' }}>
          <UnstyledButton
            onClick={() => spotlight.open()}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              width: '100%',
              height: 32,
              padding: '0 10px',
              borderRadius: 6,
              border: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'}`,
              color: isDark ? '#555' : '#aaa',
              fontSize: 13,
              transition: 'border-color 0.15s ease',
            }}
            onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.borderColor = isDark ? '#333' : '#ccc';
            }}
            onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.borderColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)';
            }}
            >
              <IconSearch size={14} />
            <span>{t('searchPlaceholder')}</span>
            <span style={{ marginLeft: 'auto', fontSize: 10, opacity: 0.5 }}>⌘K</span>
          </UnstyledButton>
        </div>
      )}

      {/* Scrollable nav area */}
      <ScrollArea style={{ flex: 1 }} scrollbarSize={4}>
        <div style={{ padding: collapsed ? '8px 4px' : '8px 6px' }}>
          {/* Search stays above the primary workflow in collapsed mode, matching
              its position in the expanded sidebar. */}
          {collapsed && (
            <Tooltip label={t('searchShortcut')} position="right" withArrow>
              <UnstyledButton
                onClick={() => spotlight.open()}
                aria-label={t('searchCommandAria')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '100%',
                  height: 32,
                  borderRadius: 6,
                  color: isDark ? '#555' : '#aaa',
                  transition: 'all 0.15s ease',
                }}
                onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)';
                  e.currentTarget.style.color = isDark ? '#ccc' : '#333';
                }}
                onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.backgroundColor = 'transparent';
                  e.currentTarget.style.color = isDark ? '#555' : '#aaa';
                }}
              >
                <IconSearch size={18} />
              </UnstyledButton>
            </Tooltip>
          )}

          {navItems.map((item, idx) => (
            <div key={item.href}>
              {/* The Build entry (idx 0) opens a menu instead of a direct
                  link — it groups "new build" with the alternative starting
                  points (existing project, template, GitHub URL) so the
                  user picks where they want to begin. The menu's primary
                  item still goes to /workspace, preserving the click-to-
                  start-a-build muscle memory. */}
              {idx === 0 ? (
                <BuildNavMenu
                  collapsed={collapsed}
                  isDark={isDark}
                  icon={<item.icon size={18} />}
                  label={item.label}
                  onOpenGitHubImport={() => setGithubImportOpen(true)}
                  onOpenWorkspace={() => router.push('/workspace')}
                  onOpenProjects={() => router.push('/projects')}
                />
              ) : (
                <NavItem
                  icon={<item.icon size={18} />}
                  label={item.label}
                  href={item.href}
                  collapsed={collapsed}
                  isDark={isDark}
                />
              )}
            </div>
          ))}

          {/* ── Current Project (under Build) ──────────────── */}
          {!collapsed && (
            <CurrentProjectRow
              isDark={isDark}
              currentProjectId={currentProjectId}
              currentProjectName={currentProjectName}
              currentProjectUuid={currentProjectUuid}
              isGenerating={isGenerating}
            />
          )}

          <Divider my={8} color={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'} />

          {/* Gallery hover preview on the collapsed rail */}
          {collapsed && (
            <CollapsedNavWithPreview
              icon={<IconPhoto size={18} />}
              label={t('community.gallery')}
              href="/gallery"
              isDark={isDark}
              router={router}
              loading={topGallery === undefined}
              items={(topGallery ?? []).slice(0, 8).map((g) => ({
                id: String(g.projectId),
                label: g.title,
                href: `/gallery/${g.projectId}`,
              }))}
              emptyLabel={t('empty.gallery')}
            />
          )}

          {/* Favorites */}
          {!collapsed && (
            <div style={{ marginBottom: 4 }}>
              <UnstyledButton
                onClick={() => setFavoritesOpen((o) => !o)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  width: '100%',
                  padding: '6px 12px',
                  borderRadius: 6,
                  color: isDark ? '#777' : '#5c6370',
                  fontSize: 11,
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: 0.5,
                  transition: 'color 0.15s ease',
                }}
                onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.color = isDark ? '#999' : '#5c6370';
                }}
                onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.color = isDark ? '#777' : '#5c6370';
                }}
              >
                <IconChevronDown
                  size={12}
                  style={{
                    transform: favoritesOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                    transition: 'transform 0.15s ease',
                    flexShrink: 0,
                  }}
                />
                <Text size="xs" style={{ flex: 1 }}>{t('sections.favorites')}</Text>
              </UnstyledButton>
              <Collapse in={favoritesOpen}>
                <div style={{ padding: '2px 0' }}>
                  {favorites.length === 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 12px', opacity: 0.5 }}>
                      <IconStar size={12} />
                      <Text size="xs" c="dimmed">{t('empty.favorites')}</Text>
                    </div>
                  )}
                  {favorites.map((fav) => (
                    <NavItem
                      key={fav.id}
                      icon={<IconStar size={14} style={{ color: '#f59e0b' }} />}
                      label={fav.label}
                      href={fav.type === 'workspace' ? `/workspace/${fav.id}` : '/workspace'}
                      collapsed={collapsed}
                      isDark={isDark}
                    />
                  ))}
                </div>
              </Collapse>
            </div>
          )}

          {/* Recent Projects */}
          {!collapsed && (
            <div style={{ marginBottom: 4 }}>
              <UnstyledButton
                onClick={() => setRecentsOpen((o) => !o)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  width: '100%',
                  padding: '6px 12px',
                  borderRadius: 6,
                  color: isDark ? '#777' : '#5c6370',
                  fontSize: 11,
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: 0.5,
                  transition: 'color 0.15s ease',
                }}
                onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.color = isDark ? '#999' : '#5c6370';
                }}
                onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.color = isDark ? '#777' : '#5c6370';
                }}
              >
                <IconChevronDown
                  size={12}
                  style={{
                    transform: recentsOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                    transition: 'transform 0.15s ease',
                    flexShrink: 0,
                  }}
                />
                <Text size="xs" style={{ flex: 1 }}>{t('sections.recentProjects')}</Text>
              </UnstyledButton>
              <Collapse in={recentsOpen}>
                <div style={{ padding: '2px 0' }}>
                  {recentProjects.length === 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 12px', opacity: 0.5 }}>
                      <IconHistory size={12} />
                      <Text size="xs" c="dimmed">{t('empty.recentProjects')}</Text>
                    </div>
                  )}
                  {recentProjects.map((project) => (
                    <NavItem
                      key={project.projectId}
                      icon={<IconBox size={14} style={{ opacity: 0.6 }} />}
                      label={project.name}
                      href={`/workspace/${project.uuid}`}
                      collapsed={collapsed}
                      isDark={isDark}
                    />
                  ))}
                </div>
              </Collapse>
            </div>
          )}

          {/* Collapsed: show current project + favorite + recent icons */}
          {collapsed && (
            <>
              {/* Pulsing build indicator in collapsed rail */}
              <CurrentProjectRail
                isDark={isDark}
                currentProjectId={currentProjectId}
                currentProjectName={currentProjectName}
                currentProjectUuid={currentProjectUuid}
                isGenerating={isGenerating}
              />
              <CollapsedNavWithPreview
                icon={<IconStar size={18} />}
                label={t('sections.favorites')}
                href="/workspace"
                isDark={isDark}
                router={router}
                loading={convexFavorites === undefined}
                accentColor="#f59e0b"
                items={favorites.slice(0, 8).map((f) => ({
                  id: String(f.id),
                  label: f.label,
                  href: f.type === 'workspace' ? `/workspace/${f.id}` : '/workspace',
                }))}
                emptyLabel={t('empty.favorites')}
              />
              <CollapsedNavWithPreview
                icon={<IconHistory size={18} />}
                label={t('sections.recentProjects')}
                href="/projects"
                isDark={isDark}
                router={router}
                loading={convexProjects === undefined}
                items={recentProjects.slice(0, 8).map((p) => ({
                  id: String(p.projectId),
                  label: p.name,
                  href: `/workspace/${p.uuid}`,
                }))}
                emptyLabel={t('empty.recentProjects')}
              />
            </>
          )}
        </div>
      </ScrollArea>

      {/* Account actions — sit above the footer border so the border aligns with chat input */}
      {!collapsed ? (
        <div style={{ padding: '6px 12px', flexShrink: 0, display: 'grid', gap: 4 }}>
          {authSession ? <CreditBalanceChip /> : null}
          {authSession ? (
            <UnstyledButton
              onClick={() => router.push('/settings/referrals')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                width: '100%',
                padding: '6px 10px',
                borderRadius: 8,
                backgroundColor: isDark ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.018)',
                color: isDark ? '#d4d4d4' : '#333',
              }}
            >
              <IconGift size={14} />
              <Text size="xs" fw={500}>{t('nav.referrals')}</Text>
            </UnstyledButton>
          ) : null}
          {isOnSettings ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 4px 2px' }}>
                <IconSettings size={13} style={{ color: isDark ? '#888' : '#666' }} />
                <Text size="xs" fw={600} c={isDark ? '#888' : '#666'} style={{ textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 10 }}>{t('settings')}</Text>
              </div>
              {([
                { value: 'profile', label: tSettings('profile.title'), icon: IconUser },
                { value: 'development', label: tSettings('development.title'), icon: IconBolt },
                { value: 'billing', label: tSettings('billing.title'), icon: IconCoin },
                { value: 'security', label: tSettings('security.title'), icon: IconShield },
              ] as const).map((tab) => {
                const TabIcon = tab.icon;
                const active = activeSettingsTab === tab.value;
                return (
                  <UnstyledButton
                    key={tab.value}
                    onClick={() => router.push(`/settings/${tab.value}`)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      width: '100%',
                      height: 30,
                      padding: '0 10px',
                      borderRadius: 6,
                      color: active
                        ? (isDark ? '#60a5fa' : '#2563eb')
                        : (isDark ? '#888' : '#666'),
                      backgroundColor: active
                        ? (isDark ? 'rgba(59,130,246,0.1)' : 'rgba(37,99,235,0.06)')
                        : 'transparent',
                      fontSize: 12,
                      fontWeight: active ? 600 : 400,
                      transition: 'all 0.12s ease',
                    }}
                    onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                      if (!active) {
                        e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)';
                        e.currentTarget.style.color = isDark ? '#ccc' : '#333';
                        e.currentTarget.style.transform = 'translateY(-1px)';
                      }
                    }}
                    onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                      if (!active) {
                        e.currentTarget.style.backgroundColor = 'transparent';
                        e.currentTarget.style.color = isDark ? '#888' : '#666';
                        e.currentTarget.style.transform = 'translateY(0)';
                      }
                    }}
                  >
                    <TabIcon size={14} />
                    <Text size="xs" fw={active ? 600 : 400}>{tab.label}</Text>
                  </UnstyledButton>
                );
              })}
            </>
          ) : (
            <UnstyledButton
              onClick={() => router.push('/settings/profile')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                width: '100%',
                padding: '6px 10px',
                borderRadius: 8,
                backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
                color: isDark ? '#d4d4d4' : '#333',
              }}
            >
              <IconSettings size={14} />
              <Text size="xs" fw={500}>{t('settings')}</Text>
            </UnstyledButton>
          )}
        </div>
      ) : (
        <div style={{ padding: '6px 0', flexShrink: 0, display: 'grid', gap: 4, justifyContent: 'center' }}>
          {authSession ? <CreditBalanceChip compact /> : null}
          {authSession ? (
            <Tooltip label={t('nav.referrals')} position="right" withArrow>
              <UnstyledButton
                onClick={() => router.push('/settings/referrals')}
                aria-label={t('nav.referrals')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 28,
                  height: 28,
                  borderRadius: 6,
                  color: isDark ? '#aaa' : '#666',
                }}
              >
                <IconGift size={15} />
              </UnstyledButton>
            </Tooltip>
          ) : null}
          <Tooltip label={t('settings')} position="right" withArrow>
            <UnstyledButton
              onClick={() => router.push('/settings/profile')}
              aria-label={t('settings')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 28,
                height: 28,
                borderRadius: 6,
                color: isDark ? '#aaa' : '#666',
              }}
            >
              <IconSettings size={15} />
            </UnstyledButton>
          </Tooltip>
        </div>
      )}

      {/* Footer — a 32px strip with the workspace's bottom-bar
          typography, so it reads as the same chrome as the rest of the
          app shell. */}
      <div
        style={{
          minHeight: 32,
          boxSizing: 'border-box',
          borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.12)'}`,
          backgroundColor: isDark ? 'rgba(20,20,28,0.7)' : 'rgba(235,237,242,0.9)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          padding: collapsed ? '0 4px' : (showReconnectButton ? '6px 12px' : '0 12px'),
        }}
      >
        {!collapsed ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  backgroundColor: backendConnected ? '#22c55e' : '#ef4444',
                  flexShrink: 0,
                  transition: 'background-color 0.3s ease',
                  ...((!backendConnected) ? { animation: 'sidebarPulseDot 2s ease-in-out infinite' } : {}),
                }}
              />
              <Text
                c={backendConnected ? (isDark ? '#737373' : '#6b7280') : '#ef4444'}
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                }}
              >
                {backendConnected
                  ? t('connected')
                  : retryCount > 0 ? t('reconnectingWithCount', { count: retryCount }) : t('reconnecting')
                }
              </Text>
              <Text
                ff="monospace"
                c={isDark ? '#737373' : '#6b7280'}
                style={{
                  marginLeft: 'auto',
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: '0.5px',
                }}
              >
                v{APP_VERSION}
              </Text>
            </div>
            {/* Show reconnect button when auto-reconnect has stopped */}
            {showReconnectButton && (
              <UnstyledButton
                onClick={onReconnect}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                  padding: '4px 10px',
                  borderRadius: 6,
                  border: '1px solid rgba(239, 68, 68, 0.2)',
                  backgroundColor: 'rgba(239, 68, 68, 0.08)',
                  color: '#f87171',
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  width: '100%',
                }}
                onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.15)';
                  e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.3)';
                }}
                onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.08)';
                  e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.2)';
                }}
              >
                <IconRefresh size={12} />
                {t('reconnect')}
              </UnstyledButton>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
            <Tooltip label={
              backendConnected
                ? t('connected')
                : retryCount > 0 ? t('retryNowWithCount', { count: retryCount }) : t('retryNow')
            } position="right" withArrow>
              <div
                onClick={!backendConnected && onReconnect ? onReconnect : undefined}
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  backgroundColor: backendConnected ? '#22c55e' : '#ef4444',
                  margin: '0 auto',
                  transition: 'background-color 0.3s ease',
                  cursor: !backendConnected ? 'pointer' : 'default',
                  ...((!backendConnected) ? { animation: 'sidebarPulseDot 2s ease-in-out infinite' } : {}),
                }}
              />
            </Tooltip>
          </div>
        )}
      </div>
      <style>{`
        @keyframes sidebarPulseDot {
          0%, 100% { opacity: 1; box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.4); }
          50% { opacity: 0.5; box-shadow: 0 0 0 4px rgba(239, 68, 68, 0); }
        }
      `}</style>
    </div>
    <GitHubImportModal
      opened={githubImportOpen}
      onClose={() => setGithubImportOpen(false)}
      isDark={isDark}
      router={router}
    />
    </div>
  );
}

/** A single Build trigger owns the new-project and import choices. */
function BuildNavMenu({
  collapsed,
  isDark,
  icon,
  label,
  onOpenGitHubImport,
  onOpenWorkspace,
  onOpenProjects,
}: {
  collapsed: boolean;
  isDark: boolean;
  icon: React.ReactNode;
  label: string;
  onOpenGitHubImport: () => void;
  onOpenWorkspace: () => void;
  onOpenProjects: () => void;
}) {
  const pathname = usePathname();
  const active = pathname === '/workspace' || pathname?.startsWith('/workspace/');
  const trigger = (
    <UnstyledButton
      aria-label={label}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        width: '100%',
        height: 32,
        padding: collapsed ? '0' : '0 12px',
        justifyContent: collapsed ? 'center' : 'flex-start',
        borderRadius: 6,
        overflow: 'hidden',
        minWidth: 0,
        color: active ? (isDark ? '#60a5fa' : '#2563eb') : (isDark ? '#888' : '#666'),
        backgroundColor: active ? (isDark ? 'rgba(59,130,246,0.1)' : 'rgba(37,99,235,0.06)') : 'transparent',
        transition: 'all 0.15s ease',
        fontSize: 13,
        fontWeight: active ? 500 : 400,
      }}
      onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
        if (!active) {
          e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)';
          e.currentTarget.style.color = isDark ? '#ccc' : '#333';
        }
      }}
      onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
        if (!active) {
          e.currentTarget.style.backgroundColor = 'transparent';
          e.currentTarget.style.color = isDark ? '#888' : '#666';
        }
      }}
    >
      <Tooltip label={label} position="right" withArrow disabled={!collapsed}>
        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 18 }}>
          {icon}
        </span>
      </Tooltip>
      {!collapsed && (
        <>
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {label}
          </span>
        </>
      )}
    </UnstyledButton>
  );

  return (
      <Menu position={collapsed ? 'right-start' : 'bottom-start'} offset={4} withinPortal shadow="md">
      <Menu.Target>
        {trigger}
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Start from</Menu.Label>
        <Menu.Item leftSection={<IconPlus size={14} />} onClick={onOpenWorkspace}>
          New build
        </Menu.Item>
        <Menu.Item leftSection={<IconFolder size={14} />} onClick={onOpenProjects}>
          My projects
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item leftSection={<IconBrandGithub size={14} />} onClick={onOpenGitHubImport}>
          From GitHub URL…
        </Menu.Item>
      </Menu.Dropdown>
      </Menu>
  );
}

/** Modal for importing a public GitHub repo as the starting tree for a new
 *  build. v1 is public-only: pastes a URL, backend clones --depth 1, scaffolds
 *  a project around it, redirects into the workspace. Auth lives upstream
 *  (the import endpoint requires a real session). */
function GitHubImportModal({
  opened,
  onClose,
  isDark: _isDark,
  router,
}: {
  opened: boolean;
  onClose: () => void;
  isDark: boolean;
  router: ReturnType<typeof useRouter>;
}) {
  const [url, setUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleImport = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Paste a GitHub URL');
      return;
    }
    // Light client-side check; the backend has the authoritative validator.
    if (!/^https:\/\/github\.com\/[^/]+\/[^/]+/.test(trimmed)) {
      setError('Looks invalid — expected https://github.com/<owner>/<repo>');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/project/import-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ repoUrl: trimmed }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setError(body?.error || `Import failed (HTTP ${res.status})`);
        setSubmitting(false);
        return;
      }
      const projectUuid = body.projectUuid || body.uuid;
      if (projectUuid) {
        router.push(`/workspace/${projectUuid}`);
      } else {
        router.push('/projects');
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={submitting ? () => {} : onClose}
      title="Import from GitHub"
      centered
      size="md"
    >
      <Text size="sm" mb="sm" c="dimmed">
        Paste a public GitHub repo URL. We&apos;ll clone the tree into a new
        Codebase project so you can build on top of it.
      </Text>
      <TextInput
        placeholder="https://github.com/owner/repo"
        value={url}
        onChange={(e) => setUrl(e.currentTarget.value)}
        disabled={submitting}
        autoFocus
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !submitting && url.trim()) handleImport();
        }}
      />
      {error && (
        <Alert color="red" icon={<IconAlertTriangle size={14} />} variant="light" mt="sm" p="xs">
          <Text size="xs">{error}</Text>
        </Alert>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <Button variant="subtle" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button onClick={handleImport} loading={submitting} disabled={!url.trim()}>
          Import
        </Button>
      </div>
    </Modal>
  );
}

/** Individual nav item — icon only when collapsed, icon+label when expanded */
function NavItem({
  icon,
  label,
  href,
  collapsed,
  isDark,
  badge,
}: {
  icon: React.ReactNode;
  label: string;
  href: string;
  collapsed: boolean;
  active?: boolean;
  isDark: boolean;
  badge?: number;
}) {
  const pathname = usePathname();
  const active = href === '/'
    ? pathname === '/'
    : pathname === href || pathname?.startsWith(href + '/');

  const content = (
    <UnstyledButton
      component="a"
      href={href}
      aria-label={label}
      onClick={(e: React.MouseEvent<HTMLAnchorElement>) => {
        // Completed workspaces register an unload guard for cached session state.
        // Internal sidebar navigation is deliberate, so let the native link leave
        // without showing (or silently cancelling) that browser prompt.
        if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
          window.__intentionalNavigation = true;
        }
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        width: '100%',
        height: 32,
        padding: collapsed ? '0' : '0 12px',
        justifyContent: collapsed ? 'center' : 'flex-start',
        borderRadius: 6,
        overflow: 'hidden',
        minWidth: 0,
        color: active
          ? (isDark ? '#60a5fa' : '#2563eb')
          : (isDark ? '#888' : '#666'),
        backgroundColor: active
          ? (isDark ? 'rgba(59,130,246,0.1)' : 'rgba(37,99,235,0.06)')
          : 'transparent',
        transition: 'all 0.15s ease',
        fontSize: 13,
        fontWeight: active ? 500 : 400,
      }}
      onMouseEnter={(e: React.MouseEvent<HTMLAnchorElement>) => {
        if (!active) {
          e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)';
          e.currentTarget.style.color = isDark ? '#ccc' : '#333';
        }
      }}
      onMouseLeave={(e: React.MouseEvent<HTMLAnchorElement>) => {
        if (!active) {
          e.currentTarget.style.backgroundColor = 'transparent';
          e.currentTarget.style.color = isDark ? '#888' : '#666';
        }
      }}
    >
      {icon}
      {!collapsed && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>{label}</span>}
      {badge && badge > 0 ? (
        <span style={{
          minWidth: 16,
          height: 16,
          borderRadius: 8,
          background: '#ef4444',
          color: 'white',
          fontSize: 10,
          fontWeight: 700,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '0 4px',
          flexShrink: 0,
        }}>
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </UnstyledButton>
  );

  if (collapsed) {
    return (
      <Tooltip label={label} position="right" withArrow>
        {content}
      </Tooltip>
    );
  }

  return content;
}

/** Collapsed-rail icon with a hover preview dropdown listing the top/recent
 *  items for the section. Tapping the main icon navigates to `href`; tapping
 *  a row in the dropdown navigates to that specific item. */
function CollapsedNavWithPreview({
  icon,
  label,
  href,
  isDark,
  router,
  items,
  loading,
  emptyLabel,
  accentColor,
}: {
  icon: React.ReactNode;
  label: string;
  href: string;
  isDark: boolean;
  router: ReturnType<typeof useRouter>;
  items: { id: string; label: string; href: string }[];
  loading?: boolean;
  emptyLabel: string;
  accentColor?: string;
}) {
  return (
    <HoverCard
      position="right-start"
      openDelay={120}
      closeDelay={80}
      shadow="md"
      withArrow
      arrowSize={10}
      offset={8}
      styles={{
        dropdown: {
          backgroundColor: isDark ? 'rgba(14,14,20,0.96)' : 'rgba(255,255,255,0.98)',
          border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}`,
          padding: 6,
          minWidth: 220,
          maxWidth: 320,
        },
      }}
    >
      <HoverCard.Target>
        <UnstyledButton
          onClick={() => router.push(href)}
          aria-label={label}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            height: 32,
            borderRadius: 6,
            color: isDark ? '#555' : '#aaa',
            transition: 'all 0.15s ease',
          }}
          onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
            e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)';
            e.currentTarget.style.color = accentColor ?? (isDark ? '#ccc' : '#333');
          }}
          onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
            e.currentTarget.style.backgroundColor = 'transparent';
            e.currentTarget.style.color = isDark ? '#555' : '#aaa';
          }}
        >
          {icon}
        </UnstyledButton>
      </HoverCard.Target>
      <HoverCard.Dropdown>
        <div style={{ padding: '2px 8px 6px' }}>
          <Text size="xs" fw={600} c={isDark ? '#888' : '#666'} style={{ textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 10 }}>
            {label}
          </Text>
        </div>
        {loading ? (
          <div style={{ padding: '8px 10px' }}>
            <Text size="xs" c="dimmed">Loading…</Text>
          </div>
        ) : items.length === 0 ? (
          <div style={{ padding: '8px 10px' }}>
            <Text size="xs" c="dimmed">{emptyLabel}</Text>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {items.map((item) => (
              <UnstyledButton
                key={item.id}
                onClick={() => router.push(item.href)}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: 4,
                  color: isDark ? '#ccc' : '#333',
                  fontSize: 12,
                  textAlign: 'left',
                  transition: 'background-color 0.12s ease',
                }}
                onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)';
                }}
                onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.currentTarget.style.backgroundColor = 'transparent';
                }}
              >
                <Text size="xs" truncate>{item.label}</Text>
              </UnstyledButton>
            ))}
          </div>
        )}
        <div style={{ borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'}`, marginTop: 4, paddingTop: 4 }}>
          <UnstyledButton
            onClick={() => router.push(href)}
            style={{
              display: 'block',
              width: '100%',
              padding: '6px 10px',
              borderRadius: 4,
              color: isDark ? '#60a5fa' : '#2563eb',
              fontSize: 11,
              fontWeight: 500,
              textAlign: 'left',
              transition: 'background-color 0.12s ease',
            }}
            onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.backgroundColor = isDark ? 'rgba(59,130,246,0.08)' : 'rgba(37,99,235,0.05)';
            }}
            onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.backgroundColor = 'transparent';
            }}
          >
            See all →
          </UnstyledButton>
        </div>
      </HoverCard.Dropdown>
    </HoverCard>
  );
}
