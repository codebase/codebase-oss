// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  FirstBuildOverlay,
  isFollowUpBuild,
  shouldShowFirstBuildOverlay,
} from './FirstBuildOverlay';

describe('shouldShowFirstBuildOverlay', () => {
  const base = { liveDraftVisible: true, followUp: false, liveRootRefreshed: false };

  it('covers the scaffold starter while a first build has no output yet', () => {
    expect(shouldShowFirstBuildOverlay(base)).toBe(true);
  });

  it('never covers the user app during a follow-up', () => {
    expect(shouldShowFirstBuildOverlay({ ...base, followUp: true })).toBe(false);
  });

  it('steps aside once the live preview shows real build output', () => {
    expect(shouldShowFirstBuildOverlay({ ...base, liveRootRefreshed: true })).toBe(false);
  });

  it('steps aside the moment the backend announces the app servable', () => {
    expect(shouldShowFirstBuildOverlay({ ...base, previewReadyEarly: true })).toBe(false);
  });

  it('steps aside once a static preview starts showing the app (preview-content-started)', () => {
    // Static scaffolds never remount a compiled root; the backend's first-root-write
    // signal is what says the starter page has become the user's app.
    expect(shouldShowFirstBuildOverlay({ ...base, previewContentStarted: true })).toBe(false);
    expect(shouldShowFirstBuildOverlay({ ...base, previewContentStarted: false })).toBe(true);
  });

  it('is off when the live preview is not the visible surface (activity view, finished build)', () => {
    expect(shouldShowFirstBuildOverlay({ ...base, liveDraftVisible: false })).toBe(false);
  });
});

describe('isFollowUpBuild', () => {
  it('is a follow-up when the build started from a finished app', () => {
    expect(isFollowUpBuild({ settledState: 'complete', buildCompleted: false })).toBe(true);
    // A reload mid-follow-up restores from idle with the prior completion flag.
    expect(isFollowUpBuild({ settledState: 'idle', buildCompleted: true })).toBe(true);
  });

  it('is a first build from the empty workspace', () => {
    expect(isFollowUpBuild({ settledState: 'idle', buildCompleted: false })).toBe(false);
  });
});

function renderOverlay(props: Partial<Parameters<typeof FirstBuildOverlay>[0]> = {}) {
  const onShowActivity = vi.fn();
  const view = render(
    <MantineProvider>
      <FirstBuildOverlay
        startedAt={Date.now() - 83_000}
        buildAlive
        stepCount={4}
        currentAction="Creating habits.js"
        glyph={null}
        isDark
        onShowActivity={onShowActivity}
        {...props}
      />
    </MantineProvider>,
  );
  return { onShowActivity, ...view };
}

describe('FirstBuildOverlay', () => {
  it('shows the building state, the latest step, elapsed time and where the app will appear', () => {
    renderOverlay();
    const overlay = screen.getByTestId('first-build-overlay');
    expect(overlay).toHaveAccessibleName('Building your app');
    expect(screen.getByRole('heading', { name: 'Building your app' })).toBeInTheDocument();
    expect(screen.getByText('Creating habits.js')).toBeInTheDocument();
    expect(screen.getByText('1m 23s')).toBeInTheDocument();
    expect(screen.getByText('Your app will appear here')).toBeInTheDocument();
  });

  it('falls back to a thinking verb between steps', () => {
    renderOverlay({ currentAction: null });
    expect(screen.queryByText('Creating habits.js')).not.toBeInTheDocument();
    expect(screen.getByText('Your app will appear here')).toBeInTheDocument();
  });

  it('opens the detailed activity from the orb', () => {
    const { onShowActivity } = renderOverlay();
    fireEvent.click(screen.getByTitle('Show build details'));
    expect(onShowActivity).toHaveBeenCalledTimes(1);
  });

  it('paints an opaque themed surface in both color schemes', () => {
    const { unmount } = renderOverlay({ isDark: true });
    const dark = screen.getByTestId('first-build-overlay').style.background;
    unmount();
    renderOverlay({ isDark: false });
    const light = screen.getByTestId('first-build-overlay').style.background;
    expect(dark).not.toBe(light);
    expect(dark).not.toMatch(/rgba\([^)]*0\.[0-8]\d*\)$/);
    expect(light).not.toMatch(/rgba\([^)]*0\.[0-8]\d*\)$/);
  });

  it('fits a phone-width preview frame without fixed-width content', () => {
    renderOverlay();
    const overlay = screen.getByTestId('first-build-overlay');
    expect(overlay.style.position).toBe('absolute');
    expect(overlay.style.inset).toMatch(/^0(px)?$/);
    expect(overlay.style.overflow).toBe('hidden');
    expect(overlay.className).toContain('first-build-overlay');
    const status = screen.getByTestId('first-build-overlay-status');
    expect(status.style.width).toBe('min(340px, 100%)');
  });
});
