/// <reference types="cypress" />
import { installEmptyWorkspaceConvex } from '../support/emptyWorkspaceConvex';

type SentWsPayload = Record<string, unknown> & { type?: string };

function changedCanvasPixels(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d')!;
  const win = canvas.ownerDocument.defaultView!;
  return new Cypress.Promise<number>(resolve => {
    // Let React and the canvas renderer commit the requested motion state first.
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
      const before = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const start = win.performance.now();
      const frame = () => {
        if (win.performance.now() - start < 240) return win.requestAnimationFrame(frame);
        const after = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let changed = 0;
        for (let index = 0; index < before.length; index += 4) {
          if (before[index] !== after[index] || before[index + 1] !== after[index + 1] || before[index + 2] !== after[index + 2]) changed++;
        }
        resolve(changed);
      };
      win.requestAnimationFrame(frame);
    }));
  });
}

function settledPausedCanvas(canvas: HTMLCanvasElement, attempts = 6): Cypress.Promise<number> {
  // The canvas library batches prop updates; require a stable rendered interval,
  // not merely the React button changing its pressed state.
  return changedCanvasPixels(canvas).then(changed => changed && attempts > 0 ? settledPausedCanvas(canvas, attempts - 1) : changed);
}

function installPlanImportWebSocket(win: Cypress.AUTWindow) {
  const NativeWebSocket = win.WebSocket;

  class FakeWebSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    readonly url: string;
    readonly protocol = '';
    readonly extensions = '';
    binaryType: BinaryType = 'blob';
    bufferedAmount = 0;
    readyState = FakeWebSocket.CONNECTING;
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onclose: ((event: CloseEvent) => void) | null = null;

    constructor(url: string) {
      this.url = url;
      setTimeout(() => {
        this.readyState = FakeWebSocket.OPEN;
        this.onopen?.(new win.Event('open'));
        this.emit({ type: 'ready', model: 'test-model' });
      }, 0);
    }

    send(raw: string) {
      const payload = JSON.parse(raw) as SentWsPayload;
      if (payload.type === 'heartbeat') {
        this.emit({ type: 'heartbeat-ack' });
        return;
      }
      if (payload.type === 'set-model') {
        this.emit({ type: 'model-changed', model: payload.modelId });
        return;
      }
      if (payload.type === 'import-plan') {
        // Server messages arrive after send() returns and optimistic state settles.
        setTimeout(() => {
          this.emit({ type: 'project-created', projectId: 'project-plan-import', displayName: 'Plan Import Test' });
          this.emit({
            type: 'plan-imported',
            markdown: `${payload.markdown}\n`,
            projectId: 'project-plan-import',
            appName: 'Plan Import Test',
            startImmediately: true,
          });
          this.emit({
            type: 'task-confirmed',
            data: {
              title: 'Task confirmed',
              subtitle: 'Building from uploaded plan.md...',
            },
          });
          this.emit({
            type: 'assistant-summary',
            keyFeatures: ['Plan import'],
            designApproach: ['Responsive design'],
            structure: ['Project files determined by chosen tech stack'],
          });
          setTimeout(() => {
            this.emit({
              type: 'build-task-created',
              task: { id: 'habit-storage', subject: 'Add streak tracking', description: 'Save daily completions', activeForm: 'Implementing streak storage', status: 'in_progress', createdAt: Date.now(), updatedAt: Date.now() },
            });
            this.emit({ type: 'narration-start' });
            this.emit({ type: 'narration-delta', text: 'Adding daily streaks ' });
            this.emit({ type: 'narration-delta', text: 'and saving each habit.' });
            this.emit({ type: 'narration', text: 'Adding daily streaks and saving each habit.' });
            for (const [path, toolName, success] of [
              ['package.json', 'read_file', true], ['src/main.tsx', 'read_file', true],
              ['src/components/HabitCard.tsx', 'write_file', true], ['src/components/StreakChart.tsx', 'write_file', true],
              ['src/lib/storage.ts', 'write_file', true], ['src/hooks/useHabits.ts', 'write_file', true],
              ['src/index.css', 'edit_file', false],
            ] as const) {
              this.emit({ type: 'tool-executing', toolName, toolArgs: { path } });
              this.emit({ type: 'tool-completed', toolName, success, result: success ? 'ok' : 'No matching text' });
            }
            this.emit({
              type: 'tool-executing',
              toolName: 'read_file',
              toolArgs: { path: 'src/App.tsx' },
              progressStep: 'Reading App.tsx',
            });
          }, 100);
        }, 50);
      }
    }

    close(code = 1000, reason = 'test close') {
      this.readyState = FakeWebSocket.CLOSED;
      this.onclose?.({ code, reason, wasClean: true } as CloseEvent);
    }

    addEventListener() {}
    removeEventListener() {}
    dispatchEvent() {
      return true;
    }

    private emit(payload: SentWsPayload) {
      this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
    }
  }

  const RoutedWebSocket = function (
    url: string | URL,
    protocols?: string | string[],
  ) {
    const href = String(url);
    if (/\/ws(?:\?|$)/.test(href) || /\/api\/ws(?:\?|$)/.test(href)) {
      return new FakeWebSocket(href);
    }
    return protocols === undefined
      ? new NativeWebSocket(url)
      : new NativeWebSocket(url, protocols);
  } as unknown as typeof WebSocket;

  Object.assign(RoutedWebSocket, {
    CONNECTING: NativeWebSocket.CONNECTING,
    OPEN: NativeWebSocket.OPEN,
    CLOSING: NativeWebSocket.CLOSING,
    CLOSED: NativeWebSocket.CLOSED,
  });
  RoutedWebSocket.prototype = NativeWebSocket.prototype;
  win.WebSocket = RoutedWebSocket;
}

describe('Workspace plan.md import', () => {
  it('uploads pasted plan markdown and starts the build flow from that plan', () => {
    const plan = '# Project Overview\n\nBuild a compact task tracker from this uploaded plan.';
    cy.visit('/workspace', {
      onBeforeLoad(win) {
        installEmptyWorkspaceConvex(win);
        installPlanImportWebSocket(win);
      },
    });
    cy.waitForHydration();

    cy.get('[aria-label="Use plan.md"]', { timeout: 15000 }).click();
    cy.get('[aria-label="Markdown plan content"]').setNativeValue(plan);
    cy.contains('button', 'Start build').click();

    cy.contains('Building from uploaded plan.md...').should('be.visible');
    cy.get('[data-testid="desktop-build-panel"]').should('be.visible');
    cy.get('.workspace-chat-panel').within(() => {
      cy.contains('Responsive design').should('be.visible');
      cy.contains('Adding daily streaks and saving each habit.').should('be.visible');
      cy.get('[aria-label="Codebase build update"]').should('have.length', 1);
    });
    cy.get('[data-testid="desktop-live-build"]').within(() => {
      cy.contains('Tasks (0/1)').should('be.visible');
      cy.contains('Add streak tracking').should('be.visible');
      cy.contains('Implementing streak storage').should('be.visible');
      cy.get('[data-testid="build-file-map"]').should('be.visible');
      cy.contains('8 files touched').should('be.visible');
      cy.get('[data-testid="build-file-map"] canvas').should('be.visible').should(($canvas) => {
        const canvas = $canvas[0] as HTMLCanvasElement;
        expect(canvas.width).to.be.greaterThan(100);
        expect(canvas.height).to.be.greaterThan(100);
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let colored = 0;
        for (let i = 0; i < pixels.length; i += 16) {
          if (pixels[i + 3]! > 50 && Math.max(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) - Math.min(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) > 50) colored++;
        }
        expect(colored, 'rendered graph pixels').to.be.greaterThan(100);
      });
      cy.get('[data-testid="build-status-bar"]').should('contain', 'Reading App.tsx');
      cy.contains('Adding daily streaks and saving each habit.').should('not.exist');
    });
    cy.get('.workspace-dock-content').should('not.be.visible');
    cy.get('[data-testid="build-file-map"] canvas').then($canvas => changedCanvasPixels($canvas[0] as HTMLCanvasElement)).should('be.greaterThan', 10);
    cy.checkAccessibility();
    cy.screenshot('live-file-map-desktop', { capture: 'viewport', disableTimersAndAnimations: false });
    cy.contains('label', 'Activity').click();
    cy.get('[aria-label="Live build activity"]').should('contain', 'Reading App.tsx');
    cy.contains('label', 'Map').click();
    cy.get('[aria-label="Pause animation"]').click().should('have.attr', 'aria-pressed', 'true');
    cy.get('[data-testid="build-file-map"] canvas').then($canvas => settledPausedCanvas($canvas[0] as HTMLCanvasElement)).should('equal', 0);
    cy.get('[aria-label="Resume animation"]').click();
    cy.intercept('GET', '**/preview/project-plan-import/src/App.tsx', {
      statusCode: 200, headers: { 'content-type': 'text/plain' }, body: 'export default function App() { return <main>Habits</main>; }',
    }).as('mapFilePreview');
    cy.intercept('GET', '**/project/project-plan-import/read-file?*', {
      statusCode: 200, headers: { 'content-type': 'text/plain' }, body: 'export default function App() { return <main>Habits</main>; }',
    });
    cy.contains('[aria-label="Files touched"] button', 'src/App.tsx: Read').focus().click();
    cy.get('[aria-label="Open src/App.tsx"]').click();
    cy.contains('[role="tab"]', 'Files').should('have.attr', 'aria-selected', 'true');
    cy.wait('@mapFilePreview');
    cy.get('[role="tabpanel"]:visible').should('contain', 'App.tsx');
    cy.contains('[role="tab"]', 'Prompts').click();
    cy.contains('Uploaded plan.md').should('be.visible');
    cy.contains('[role="tab"]', 'Files').click();
    cy.contains('plan.md').should('be.visible');
  });
});
