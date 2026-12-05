import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const easyMode = fs.readFileSync(path.join(__dirname, 'WorkspacePage.tsx'), 'utf8');
const toolbar = fs.readFileSync(path.join(__dirname, 'VisualEditToolbar.tsx'), 'utf8');

/**
 * The visual editor toolbar shipped seven buttons on the Easy Mode surface
 * while that page mounted a handler for none of them — clicking a tool only
 * relabelled a pill. These guard the two rules that keeps it honest: a mode is
 * offered only when its handler is mounted, and Easy Mode never routes an
 * instruction through a window event it does not listen for.
 */
describe('Easy Mode visual editor', () => {
  it('only offers modes it has mounted a handler for', () => {
    const declared = easyMode.match(/const EASY_EDIT_MODES: readonly VisualEditMode\[\] = \[([^\]]*)\]/);
    expect(declared).not.toBeNull();

    const modes = declared![1]!.split(',').map((m) => m.trim().replace(/'/g, '')).filter(Boolean);
    expect(modes).toEqual(['comment', 'draw', 'zoom']);
    expect(easyMode).toContain('enabledModes={EASY_EDIT_MODES}');

    // Every enabled mode needs the component that actually implements it.
    const handlerFor: Record<string, string> = {
      comment: '<CommentOverlay',
      draw: '<DrawOverlay',
      zoom: 'zoomState.containerStyle',
    };
    for (const mode of modes) {
      expect(easyMode).toContain(handlerFor[mode]!);
    }
  });

  it('lets the toolbar hide modes the host has not mounted', () => {
    expect(toolbar).toContain('enabledModes');
    expect(toolbar).toContain('MODES.filter((m) => enabledModes.includes(m.id))');
    // The pill used to hardcode a fallback to 'tweaks', which Easy Mode does
    // not mount — it must open a mode the host actually offers.
    expect(toolbar).not.toContain("onModeChange(isEditing ? 'none' : 'tweaks')");
  });

  it('applies the zoom transform instead of only rendering its controls', () => {
    // zoomState reached the toolbar but nothing else, so the percentage moved
    // and the preview did not.
    expect(easyMode).toContain('zoomState.containerStyle');
    expect(easyMode).toContain('zoomState.innerStyle');
    expect(easyMode).toContain('zoomState.onWheel');
  });

  it('fans comment pins over the socket rather than keeping them local', () => {
    expect(easyMode).toContain('useComments(projectId, queueSend)');
  });

  it('never routes an instruction through the chat-prefill window event', () => {
    // The event's only listener lived in the retired second workspace page.
    expect(easyMode).not.toContain('codebase:chat-prefill');
  });

  it('yields pointer input to the overlay only after terminal preview checks', () => {
    expect(easyMode).toContain('annotatingPreview');
    expect(easyMode).toContain(
      "pointerEvents: !liveDraftVisible && annotatingPreview ? 'none' : undefined",
    );
    expect(easyMode).toContain(
      "active={!liveDraftVisible && visualEdit.mode === 'comment'}",
    );
    expect(easyMode).toContain(
      "active={!liveDraftVisible && visualEdit.mode === 'draw'}",
    );
    expect(easyMode).toContain(
      "onWheel={!liveDraftVisible && visualEdit.mode === 'zoom' ? zoomState.onWheel : undefined}",
    );
    expect(easyMode).toContain(
      "...(!liveDraftVisible ? zoomState.innerStyle : {})",
    );
  });
});
