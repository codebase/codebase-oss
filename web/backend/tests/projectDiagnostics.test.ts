/**
 * Project Diagnostics — handler-core contract tests.
 *
 * Exercises buildProjectDiagnostics() with injected fakes so we can
 * assert composition of project metadata + in-memory session state +
 * Convex previewState without booting Express, Convex, or the agent.
 */
import { describe, it, expect } from 'vitest';

// @ts-expect-error — plain JS module
import { buildProjectDiagnostics } from '../routes/v1/projects.js';

type Project = {
  id: string;
  name?: string;
  scaffoldId?: string;
  projectType?: string;
  path?: string;
  sessionId?: string;
  createdAt?: number;
};

type Session = {
  sessionId: string;
  model?: string;
  isGenerating?: boolean;
  qaReady?: boolean;
  devServerPort?: number;
  buildProgress?: { lastStep?: string; turn?: number; filesCreated?: string[] } | null;
  lastBuildFailure?: { reason: string; hint?: string; at?: number } | null;
  qualityNotes?: { version: number; headline: string; primary: unknown[]; more: unknown[] } | null;
};

function makeDeps(opts: {
  project?: Project | null;
  session?: Session | null;
  convexProject?: { previewState?: unknown } | null;
  convexFails?: boolean;
  convexApi?: object | null;
}) {
  return {
    projectService: { getProject: async () => opts.project ?? null },
    getSession: () => opts.session ?? null,
    convexQuery: async () => {
      if (opts.convexFails) throw new Error('Convex down');
      return opts.convexProject ?? null;
    },
    getConvexInternal: async () =>
      opts.convexApi === undefined ? { projects: { getInternal: 'fake-ref' } } : opts.convexApi,
  };
}

describe('buildProjectDiagnostics', () => {
  it('returns 404 when the project is unknown', async () => {
    const result = await buildProjectDiagnostics('missing-id', makeDeps({ project: null }));
    expect(result.status).toBe(404);
    expect(result.body.error).toBe('Project not found');
  });

  it('returns project metadata with null session/previewState when nothing else is live', async () => {
    const project: Project = {
      id: 'p1',
      name: 'Demo',
      scaffoldId: 'scaffold-react',
      projectType: 'react',
      path: '/tmp/p1',
      createdAt: 1700000000000,
    };
    const result = await buildProjectDiagnostics('p1', makeDeps({ project, convexProject: null }));
    expect(result.status).toBe(200);
    expect(result.body.project).toMatchObject({
      id: 'p1',
      name: 'Demo',
      scaffold: 'scaffold-react',
      projectType: 'react',
    });
    expect(result.body.session).toBeNull();
    expect(result.body.previewState).toBeNull();
  });

  it('surfaces live in-memory session state when a build is running', async () => {
    const project: Project = { id: 'p1', sessionId: 's-abc' };
    const session: Session = {
      sessionId: 's-abc',
      model: 'claude-sonnet-4-6',
      isGenerating: true,
      qaReady: false,
      devServerPort: 4321,
      buildProgress: { lastStep: 'Writing app/page.tsx', turn: 3, filesCreated: ['app/page.tsx'] },
      lastBuildFailure: null,
      qualityNotes: { version: 1, headline: 'Your app renders, but it throws an error that still needs fixing', primary: [], more: [] },
    };
    const result = await buildProjectDiagnostics('p1', makeDeps({ project, session }));
    expect(result.status).toBe(200);
    expect(result.body.session).toEqual({
      sessionId: 's-abc',
      model: 'claude-sonnet-4-6',
      isGenerating: true,
      qaReady: false,
      serverPort: 4321,
      buildProgress: session.buildProgress,
      lastFailure: null,
      qualityNotes: session.qualityNotes,
    });
  });

  it('coerces an undefined qaReady to null so callers can distinguish "unset" from "ready"', async () => {
    const project: Project = { id: 'p1', sessionId: 's' };
    const session: Session = { sessionId: 's' }; // qaReady not set
    const result = await buildProjectDiagnostics('p1', makeDeps({ project, session }));
    expect(result.body.session.qaReady).toBeNull();
  });

  it('surfaces lastBuildFailure when the prior build crashed', async () => {
    const project: Project = { id: 'p1', sessionId: 's' };
    const session: Session = {
      sessionId: 's',
      lastBuildFailure: { reason: 'aborted', hint: 'Previous build was stopped.', at: 123 },
    };
    const result = await buildProjectDiagnostics('p1', makeDeps({ project, session }));
    expect(result.body.session.lastFailure).toEqual({
      reason: 'aborted',
      hint: 'Previous build was stopped.',
      at: 123,
    });
  });

  it('returns the previewState column from Convex when present', async () => {
    const project: Project = { id: 'p1', sessionId: 's' };
    const previewState = {
      status: 'failed',
      buildId: 'b-9',
      validatedAt: 1700000000000,
      error: { reason: 'build-error', hint: 'tsc failed', buildLog: '...' },
    };
    const result = await buildProjectDiagnostics(
      'p1',
      makeDeps({ project, convexProject: { previewState } }),
    );
    expect(result.body.previewState).toEqual(previewState);
  });

  it('does not fail the whole endpoint when Convex throws', async () => {
    const project: Project = { id: 'p1', sessionId: 's' };
    const result = await buildProjectDiagnostics('p1', makeDeps({ project, convexFails: true }));
    expect(result.status).toBe(200);
    expect(result.body.previewState).toBeNull();
  });

  it('returns previewState null when convex api module is unavailable (fresh clone)', async () => {
    const project: Project = { id: 'p1', sessionId: 's' };
    const result = await buildProjectDiagnostics('p1', makeDeps({ project, convexApi: null }));
    expect(result.body.previewState).toBeNull();
  });
});
