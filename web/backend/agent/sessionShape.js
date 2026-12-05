/**
 * The one shape every live session starts from.
 *
 * createSession, the Convex restore and the disk restore each used to spell
 * out their own entry object, and the restores forgot the runtime-only fields
 * (phase machine, file cache, context manager, Convex touch clock). Every
 * constructor now spreads this base and overrides only what it knows.
 */
import { createBuildPhase } from './buildPhase.js';

export function createSessionShape(overrides = {}) {
  return {
    conversation: null,
    userId: null,
    sessionId: null,
    projectId: null,
    projectUuid: null,
    appName: null,
    projectDir: null,
    provider: 'unknown',
    model: null,
    autoRouting: false,
    requestedModel: null,
    routingReceipts: [],
    state: 'idle',
    phase: createBuildPhase(),
    /** The build turn in flight (agent/buildRun.js); null between builds. */
    currentRun: null,
    lastActivity: Date.now(),
    wsClients: new Set(),
    wsClientsMeta: new Map(),
    _lastConvexTouchAt: Date.now(),
    // Project type: 'static' | 'built-frontend' | 'node-backend' | 'fullstack'
    projectType: 'static',
    // Adaptive questions state
    originalPrompt: '',
    qaHistory: [],
    questionHistory: [],
    questionCount: 0,
    lastQuestion: null,
    currentPlan: null,
    // Follow-up conversation history
    followUpHistory: [],
    // Chat-first routing history
    chatHistory: [],
    // Build history and the last published outcome (restored from metadata)
    buildCount: 0,
    buildLedger: [],
    lastBuildOutcome: null,
    qualityBaseline: null,
    buildCompleted: false,
    // Gallery publish state
    published: false,
    forkedFrom: null,
    templateTitle: null,
    // ChatContextManager state (Q-14) — lazily instantiated on first use
    // so sessions that never trip the context-budget tiers pay nothing.
    fileCache: new Map(),   // relPath → { content: string | null, mtime: number }
    userWrites: new Map(),  // relPath → timestamp of last user-initiated write
    ctxManager: null,
    ...overrides,
  };
}

/**
 * Has this session run a build turn before? One answer for the engine and the
 * WebSocket handler. A build counts once it is admitted (buildCount is bumped
 * at the start of the turn, so a failed first build still makes the retry a
 * follow-up: the project has files). A chat-only reply is not a build, and a
 * project restored as completed (template fork, restart) has been built.
 */
export function isFollowUpSession(session) {
  if (!session) return false;
  return (Number(session.buildCount) || 0) > 0 || session.buildCompleted === true;
}
