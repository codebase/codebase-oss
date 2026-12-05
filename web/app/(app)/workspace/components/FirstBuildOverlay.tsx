'use client';

/**
 * Building state over the live preview during a project's FIRST build.
 *
 * The live preview starts on the scaffold's generic starter page and, for
 * most of a first build, nothing the model writes is visible there yet. Users
 * read that starter as "nothing is happening" or "it built the wrong app"
 * (GUI audit 2026-09-30). Until the preview shows real build output, cover it
 * with the same building orb and live status line the activity view uses.
 * Follow-ups never get the overlay: the user's app is already in the frame.
 */
import { Text } from '@mantine/core';
import type { EasyState } from './easyModeStateMachine';
import { LiveStatusLine } from './LiveStatusLine';
import { ProgressOrb } from './ProgressOrb';

export function shouldShowFirstBuildOverlay({
  liveDraftVisible,
  followUp,
  liveRootRefreshed,
  previewReadyEarly = false,
  previewContentStarted = false,
}: {
  /** The live preview frame is the visible building surface. */
  liveDraftVisible: boolean;
  followUp: boolean;
  /** The preview already remounted on the build's own app root. */
  liveRootRefreshed: boolean;
  /** The backend announced the app servable (`preview-ready-early`); the
   *  remaining work is a quality pass the user need not wait behind. */
  previewReadyEarly?: boolean;
  /** A static preview's served root was first written (`preview-content-started`);
   *  live reload is now showing the app filling in, as HMR does for Vite. */
  previewContentStarted?: boolean;
}): boolean {
  return liveDraftVisible && !followUp && !liveRootRefreshed && !previewReadyEarly && !previewContentStarted;
}

/**
 * Whether the build that just started edits an existing app. `settledState`
 * is the last non-building machine state; a reload mid-build restores from
 * idle, where the backend's prior-completion flag is the only evidence.
 */
export function isFollowUpBuild({
  settledState,
  buildCompleted,
}: {
  settledState: EasyState;
  buildCompleted: boolean;
}): boolean {
  return settledState === 'complete' || buildCompleted;
}

interface FirstBuildOverlayProps {
  startedAt: number | null;
  buildAlive: boolean;
  stepCount: number;
  /** Friendly current action, e.g. "Creating habits.js". */
  currentAction: string | null;
  glyph: string | null;
  isDark: boolean;
  onShowActivity: () => void;
}

export function FirstBuildOverlay({
  startedAt,
  buildAlive,
  stepCount,
  currentAction,
  glyph,
  isDark,
  onShowActivity,
}: FirstBuildOverlayProps) {
  return (
    <section
      aria-label="Building your app"
      data-testid="first-build-overlay"
      className="first-build-overlay"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 3,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        padding: 16,
        overflow: 'hidden',
        textAlign: 'center',
        background: isDark ? 'rgb(10, 10, 18)' : 'rgb(248, 250, 252)',
      }}
    >
      <div className="first-build-orb">
        <ProgressOrb
          stepCount={stepCount}
          buildStartedAt={startedAt || undefined}
          buildAlive={buildAlive}
          isDark={isDark}
          onToggle={onShowActivity}
        />
      </div>
      <Text
        component="h2"
        style={{
          margin: 0,
          color: isDark ? 'rgba(255,255,255,0.94)' : 'rgba(15,23,42,0.9)',
          fontSize: 18,
          fontWeight: 700,
          lineHeight: 1.25,
        }}
      >
        Building your app
      </Text>
      <div data-testid="first-build-overlay-status" style={{ width: 'min(340px, 100%)' }}>
        <LiveStatusLine
          active
          startedAt={startedAt}
          currentAction={currentAction}
          glyph={glyph}
          isDark={isDark}
          accent={isDark ? '#818cf8' : '#6366f1'}
          compact
        />
      </div>
      <Text
        size="xs"
        style={{ color: isDark ? 'rgba(255,255,255,0.48)' : 'rgba(15,23,42,0.52)' }}
      >
        Your app will appear here
      </Text>
    </section>
  );
}
