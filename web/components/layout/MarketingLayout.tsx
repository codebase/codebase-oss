'use client';

import { useCallback, useEffect, useState } from 'react';
import { useComputedColorScheme } from '@mantine/core';
import { Aurora, Particles } from '@/components/effects';
import { MarketingHeader } from './MarketingHeader';
import { Footer } from './Footer';
import { SearchSpotlight } from './SearchSpotlight';
import { WorkspaceSidebar } from '@/app/(app)/workspace/components/WorkspaceSidebar';
import { useBreakpoint } from '@/lib/hooks/useBreakpoint';
import { routeNeedsConvex } from '@/lib/routing/convexRoutes';
import { useCachedCurrentProject } from '@/lib/stores/currentProjectStore';
import { usePathname } from 'next/navigation';

interface MarketingLayoutProps {
  children: React.ReactNode;
  background?: 'ambient' | 'none';
}

const SIDEBAR_COLLAPSED_KEY = 'codebase-sidebar-collapsed';

// Wrapper that hosts WorkspaceSidebar on marketing pages so the visual
// shell matches /workspace exactly. Persists collapse state under the
// same localStorage key as AppLayout so toggling on either surface
// follows the user across.
//
// "Current Project" comes from the snapshot AppLayout persisted rather than a
// live query: these routes are Lighthouse-gated and routeNeedsConvex() keeps
// them off Convex, so there is no client here to resolve a project name with.
// Passing it explicitly also covers the marketing routes that *are* Convex
// routes (/referrals, /pricing) — the live sidebar takes this as a prop too and
// would otherwise render nothing.
function MarketingShellSidebar() {
  const { isDesktop } = useBreakpoint();
  const pathname = usePathname();
  const currentProject = useCachedCurrentProject();
  const [collapsed, setCollapsed] = useState(true);
  const [resolved, setResolved] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
      if (stored !== null) setCollapsed(JSON.parse(stored));
    } catch { /* ignore */ }
    setResolved(true);
  }, []);

  const onToggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  if (!isDesktop || !resolved) return null;
  return (
    <WorkspaceSidebar
      collapsed={collapsed}
      onToggle={onToggle}
      liveData={routeNeedsConvex(pathname)}
      currentProjectId={currentProject?.projectId ?? null}
      currentProjectName={currentProject?.name ?? undefined}
      currentProjectUuid={currentProject?.uuid ?? undefined}
    />
  );
}

function AmbientMarketingBackground({ isDark }: { isDark: boolean }) {
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        background: isDark ? '#000' : '#f6f8fc',
      }}
    >
      <Aurora
        colorStops={
          isDark
            ? ['#2563eb', '#06b6d4', '#7c3aed', '#14b8a6']
            : ['rgba(37,99,235,0.22)', 'rgba(20,184,166,0.16)', 'rgba(124,58,237,0.16)', 'rgba(245,158,11,0.10)']
        }
        brightness={isDark ? 0.11 : 0.09}
        blend={0.9}
        speed={0.45}
      />
      <Particles
        count={isDark ? 34 : 24}
        color={isDark ? 'rgba(96, 165, 250, 0.18)' : 'rgba(37, 99, 235, 0.10)'}
        speed={0.22}
        size={1.35}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: isDark
            ? 'linear-gradient(rgba(255,255,255,0.018) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.018) 1px, transparent 1px)'
            : 'linear-gradient(rgba(15,23,42,0.025) 1px, transparent 1px), linear-gradient(90deg, rgba(15,23,42,0.025) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
          maskImage: 'linear-gradient(to bottom, rgba(0,0,0,0.9), rgba(0,0,0,0.35) 78%, transparent)',
          WebkitMaskImage: 'linear-gradient(to bottom, rgba(0,0,0,0.9), rgba(0,0,0,0.35) 78%, transparent)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: isDark
            ? 'linear-gradient(180deg, rgba(0,0,0,0.12) 0%, rgba(0,0,0,0.45) 72%, #000 100%)'
            : 'linear-gradient(180deg, rgba(246,248,252,0.18) 0%, rgba(246,248,252,0.60) 78%, #f6f8fc 100%)',
        }}
      />
    </div>
  );
}

export function MarketingLayout({ children, background = 'ambient' }: MarketingLayoutProps) {
  const colorScheme = useComputedColorScheme('dark');
  const isDark = colorScheme === 'dark';

  return (
    <div
      style={{
        position: 'relative',
        isolation: 'isolate',
        display: 'flex',
        flexDirection: 'row',
        minHeight: '100vh',
        backgroundColor: isDark ? '#000' : '#f6f8fc',
      }}
    >
      {background === 'ambient' && <AmbientMarketingBackground isDark={isDark} />}
      {/* Pin the sidebar full-height so its bottom strip (Settings + connection
          footer) stays at the viewport bottom while the long marketing content
          scrolls past — otherwise the 100vh rail scrolls away and leaves a gap. */}
      <div style={{ position: 'sticky', top: 0, alignSelf: 'flex-start', height: '100vh', zIndex: 3, flexShrink: 0 }}>
        <MarketingShellSidebar />
      </div>
      <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: '100vh' }}>
        <MarketingHeader />
        <main
          id="main"
          tabIndex={-1}
          style={{ flex: 1, outline: 'none' }}
        >
          {children}
        </main>
        <Footer />
      </div>
      <SearchSpotlight />
    </div>
  );
}
