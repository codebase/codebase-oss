'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import { Header } from './Header';
import { WorkspaceSidebar } from '@/app/(app)/workspace/components/WorkspaceSidebar';
import { SearchSpotlight } from './SearchSpotlight';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { useSession } from 'next-auth/react';
import { useBreakpoint } from '@/lib/hooks';
import { getOrCreateAnonId } from '@/app/(app)/workspace/utils';
import { useActiveBuildStore, useActiveBuildHydrated } from '@/lib/stores/activeBuildStore';
import { useCurrentProjectStore } from '@/lib/stores/currentProjectStore';

const STORAGE_KEY = 'codebase-sidebar-collapsed';

interface AppLayoutProps {
  children: React.ReactNode;
}

export function AppLayout({ children }: AppLayoutProps) {
  const [collapsed, setCollapsed] = useState(true);
  const [collapsePreferenceResolved, setCollapsePreferenceResolved] = useState(false);
  const { isMobile } = useBreakpoint();
  const mobileMenu = isMobile;

  // Use the same persisted guest identity as the workspace so shell lookups
  // keep "current project" data stable on public/shared routes.
  const { data: authSession } = useSession();
  const userId = authSession?.user?.id || authSession?.user?.email || getOrCreateAnonId();
  const settingsIdentity = authSession?.user?.id || authSession?.user?.email || '';
  const accountSettings = useQuery(api.accountSettings.get, settingsIdentity ? { externalId: settingsIdentity } : 'skip');

  // "Current Project" follows the build the user is actually in. That pointer
  // lives in a persisted store rather than in the workspace, so leaving the
  // workspace no longer drops it. Most-recently-touched stays as the fallback
  // for users who have not started a build yet, and covers an active build
  // whose project has since been deleted.
  const hydrated = useActiveBuildHydrated();
  const activeBuild = useActiveBuildStore((state) => state.activeBuild);
  const activeUuid = hydrated ? activeBuild?.projectUuid ?? null : null;

  const activeProject = useQuery(
    api.projects.getByUuid,
    activeUuid ? { uuid: activeUuid, viewerUserId: userId } : 'skip',
  );
  const recentProjects = useQuery(api.projects.listByUser, { userId, limit: 1 });
  const latestProject = useMemo(
    () => activeProject ?? recentProjects?.[0] ?? null,
    [activeProject, recentProjects],
  );

  const currentProjectName = useMemo(
    () =>
      latestProject?.name ||
      latestProject?.slug ||
      latestProject?.originalPrompt?.slice(0, 40) ||
      undefined,
    [latestProject],
  );

  // Only claim "building" when the resolved project is the one being built —
  // otherwise a stale pointer would animate the fallback project.
  const isBuilding =
    activeBuild?.status === 'running' &&
    Boolean(latestProject) &&
    activeBuild.projectUuid === latestProject?.uuid;

  // Publish what the shell resolved so Convex-free marketing routes (/, /themes)
  // can render the same Current Project section instead of silently dropping it.
  // Gate on the queries having settled: `useQuery` is `undefined` while in
  // flight, and writing during that window would clear the snapshot on every
  // shell navigation and make the section vanish on the next marketing page.
  const setCurrentProject = useCurrentProjectStore((state) => state.setCurrentProject);
  const projectsResolved =
    hydrated && recentProjects !== undefined && (!activeUuid || activeProject !== undefined);

  useEffect(() => {
    if (!projectsResolved) return;
    setCurrentProject(
      latestProject
        ? {
            projectId: latestProject.projectId,
            name: currentProjectName ?? null,
            uuid: latestProject.uuid ?? null,
          }
        : null,
    );
  }, [projectsResolved, latestProject, currentProjectName, setCurrentProject]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored !== null) {
        setCollapsed(JSON.parse(stored));
        setCollapsePreferenceResolved(true);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (collapsePreferenceResolved) return;
    if (!accountSettings) return;
    setCollapsed(accountSettings.preferences.sidebarCollapsed);
    setCollapsePreferenceResolved(true);
  }, [accountSettings, collapsePreferenceResolved]);

  const handleToggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  return (
    <div style={{
      display: 'flex',
      // dvh, not vh: on mobile Safari 100vh is the *large* viewport, so the
      // bottom of a full-height shell sits behind the dynamic toolbar and any
      // bottom-pinned row goes with it. The consent bar is a fixed overlay, so
      // subtract its published height too or it lands on that same row.
      height: 'calc(100dvh - var(--consent-banner-h, 0px))',
      overflow: 'hidden',
      backgroundColor: 'light-dark(#e6e9ef, #000)',
      backgroundImage: 'radial-gradient(ellipse 60% 50% at 50% 40%, rgba(59,130,246,0.04) 0%, transparent 70%)',
    }}>
      {!mobileMenu && (
        <WorkspaceSidebar
          collapsed={collapsed}
          onToggle={handleToggle}
          currentProjectId={latestProject?.projectId ?? null}
          currentProjectName={currentProjectName}
          currentProjectUuid={latestProject?.uuid}
          isGenerating={isBuilding}
        />
      )}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <Header
          currentProjectId={latestProject?.projectId ?? null}
          currentProjectName={currentProjectName}
          currentProjectUuid={latestProject?.uuid}
        />
        <main
          id="main"
          tabIndex={-1}
          className="app-scroll-root"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            // light-dark() rather than a fixed near-black: every AppLayout page
            // (gallery, skills, frameworks, benchmark…) rendered light-scheme
            // text on a dark slab otherwise. Pages used to paper over this with
            // their own background; the shell owns it now.
            backgroundColor: 'light-dark(#eef0f4, #020208)',
            outline: 'none',
          }}
        >
          {children}
        </main>
      </div>
      <SearchSpotlight sidebarCollapsed={collapsed} onToggleSidebar={handleToggle} />
    </div>
  );
}
