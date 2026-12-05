/**
 * Static-serve previews reload live (staticPreviewServer --watch), but the
 * workspace kept its first-build overlay up for the whole model loop because
 * nothing told it the app had started appearing. The announcer names that
 * moment: the first write to the served root during a static build.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createStaticContentAnnouncer,
  isStaticRootContentPath,
  // @ts-expect-error — plain JS module
} from '../agent/nativeStream/staticContentSignal.js';

describe('isStaticRootContentPath', () => {
  it('recognises the entry the browser renders for each static scaffold', () => {
    for (const p of ['index.html', 'src/main.js', 'src/pages/home.js', 'src/game.js', './index.html', '/src/pages/home.js']) {
      expect(isStaticRootContentPath(p)).toBe(true);
    }
  });

  it('ignores support modules, styles and assets', () => {
    for (const p of ['src/dates.js', 'src/habits.js', 'styles/app.css', 'assets/favicon.svg', 'src/pages/detail.js', 'AGENTS.md']) {
      expect(isStaticRootContentPath(p)).toBe(false);
    }
  });
});

describe('createStaticContentAnnouncer', () => {
  function make(session: Record<string, unknown>) {
    const sendAll = vi.fn();
    const log = { info: vi.fn() };
    const announcer = createStaticContentAnnouncer({ session, sendAll, log, now: () => 200_000 });
    return { announcer, sendAll, log };
  }

  it('announces once, on the first root write of a static build', () => {
    const session = { sessionId: 's', projectId: 'p', projectType: 'static', buildStartedAt: 50_000 };
    const { announcer, sendAll, log } = make(session);
    expect(announcer.noteFileWritten('src/dates.js')).toBe(false);
    expect(announcer.noteFileWritten('src/pages/home.js')).toBe(true);
    expect(announcer.noteFileWritten('index.html')).toBe(false);
    expect(sendAll).toHaveBeenCalledTimes(1);
    expect(sendAll).toHaveBeenCalledWith('preview-content-started', {
      projectId: 'p', filePath: 'src/pages/home.js', sinceBuildStartMs: 150_000,
    });
    expect(log.info).toHaveBeenCalledWith('preview-content-started', expect.objectContaining({
      sessionId: 's', projectId: 'p', filePath: 'src/pages/home.js', sinceBuildStartMs: 150_000,
    }));
  });

  it('stays silent for previews that already show the build filling in (Vite, Next)', () => {
    const { announcer, sendAll } = make({ projectId: 'p', projectType: 'built-frontend' });
    expect(announcer.noteFileWritten('index.html')).toBe(false);
    expect(sendAll).not.toHaveBeenCalled();
  });

  it('reports no build-start offset when the session has none', () => {
    const { announcer, sendAll } = make({ projectId: 'p', projectType: 'static' });
    announcer.noteFileWritten('index.html');
    expect(sendAll.mock.calls[0][1]).toMatchObject({ sinceBuildStartMs: null });
  });
});
