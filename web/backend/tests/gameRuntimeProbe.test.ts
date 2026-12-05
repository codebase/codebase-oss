/**
 * The game probe fails a build on an engine crash. Console noise the rest of
 * the browser gate ignores (missing favicon, HMR sockets, blank messages)
 * is not a crash.
 */
import { describe, expect, it } from 'vitest';
import { collectIntentErrors } from '../agent/previewSmoke/intent.js';

type Listener = (arg: any) => void;

function fakeGamePage({ consoleErrors = [] as string[], pageErrors = [] as string[] } = {}) {
  const listeners: Record<string, Listener[]> = {};
  let evaluateCalls = 0;
  return {
    on(event: string, fn: Listener) { (listeners[event] ||= []).push(fn); },
    off(event: string, fn: Listener) { listeners[event] = (listeners[event] || []).filter((l) => l !== fn); },
    async evaluate() {
      evaluateCalls += 1;
      if (evaluateCalls === 1) return { x: 10, y: 10 }; // canvas centre
      if (evaluateCalls === 2) return []; // KAPLAY-caught errors
      return { hasCanvas: true, canvasCount: 1, hasGameSurface: true };
    },
    mouse: {
      async click() {
        for (const text of consoleErrors) {
          for (const l of listeners.console || []) l({ type: () => 'error', text: () => text });
        }
        for (const message of pageErrors) {
          for (const l of listeners.pageerror || []) l(new Error(message));
        }
      },
    },
    keyboard: { async press() {} },
    async waitForTimeout() {},
  };
}

const crashFindings = (errors: string[]) => errors.filter((e) => /threw a runtime error/.test(e));

describe('game runtime probe', () => {
  it('ignores console noise the browser gate already ignores', async () => {
    const page = fakeGamePage({
      consoleErrors: [
        '',
        'Failed to load resource: the server responded with a status of 404 (Not Found)',
        "[vite] failed to connect to websocket",
      ],
    });
    expect(crashFindings(await collectIntentErrors(page, 'http://p/', 'a breakout game', ['game']))).toEqual([]);
  });

  it('reports the first non-empty crash message', async () => {
    const page = fakeGamePage({ consoleErrors: ['', 'Uncaught TypeError: area is not a function'] });
    const findings = crashFindings(await collectIntentErrors(page, 'http://p/', 'a breakout game', ['game']));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('Uncaught TypeError: area is not a function');
  });

  it('still fails on an uncaught page error', async () => {
    const page = fakeGamePage({ pageErrors: ['Cannot read properties of undefined (reading "pos")'] });
    const findings = crashFindings(await collectIntentErrors(page, 'http://p/', 'a breakout game', ['game']));
    expect(findings[0]).toContain('reading "pos"');
  });
});
