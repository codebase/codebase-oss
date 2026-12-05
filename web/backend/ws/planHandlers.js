/**
 * Plan management handlers.
 *
 * Handles plan revision, approval, and the startBuildFromQA helper
 * that formats Q&A history into a build prompt and kicks off the build.
 */
import { sendError, sendToSession } from './protocol.js';
import { flag } from '../lib/env.js';
import { getSession, persistSession } from '../agent/sessionManager.js';
import {
  BuildQueueAdmissionError,
  checkBuildAdmission,
  cancelBuildJobs,
  enqueueBuild,
  getBuildQueueStats,
  summarizeBuildQueueStatus,
} from '../lib/buildQueue.js';
import { assertBuildAdmissionOpen } from '../agent/buildDrainState.js';
import { resolveScaffoldFromQA } from '../services/scaffoldResolver.js';
import { glueRevisePlan, glueBuildSummary, isGlueAvailable } from '../glue/glueClient.js';
import { promises as fs } from 'fs';
import path from 'path';
import { writeAgentsMd } from './agentsmd.js';
import {
  planNeedsBackend,
  detectBackendNeeds,
  isBackendProvisioningAvailable,
  provisionBackend,
} from '../lib/trailbaseOrchestrator.js';
import { ensureBackendCapability } from '../lib/backendCapability.js';
import { createLogger } from '../lib/logger.js';
import { markBuildQueued } from '../agent/buildRuntimeState.js';
import { watchQueuedBuildPosition } from './buildQueueUpdates.js';
import { recordPreQueueOutcome } from './preQueueOutcome.js';
import { beginPendingPipeline, finishPendingPipeline, isPipelineCancelled } from './pipelineCancellation.js';

const log = createLogger('PlanHandlers');
const MAX_IMPORTED_PLAN_CHARS = 200_000;
const RECENT_PLAN_APPROVAL_WINDOW_MS = 10_000;

export function extractImportedPlanMarkdown(parsed = {}) {
  return parsed.markdown ?? parsed.planMarkdown ?? parsed.content ?? parsed.text ?? '';
}

export function normalizeImportedPlanMarkdown(value) {
  const markdown = String(value ?? '').replace(/\r\n?/g, '\n').trim();
  if (!markdown) {
    throw new Error('Paste a Markdown plan before starting the build.');
  }
  if (markdown.length > MAX_IMPORTED_PLAN_CHARS) {
    throw new Error(`Plan is too large. Keep plan.md under ${MAX_IMPORTED_PLAN_CHARS.toLocaleString()} characters.`);
  }
  return `${markdown}\n`;
}

export function summarizeImportedPlanPrompt(markdown) {
  const heading = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const fallback = markdown
    .split('\n')
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find(Boolean);
  const title = (heading || fallback || 'Uploaded plan.md').slice(0, 120);
  return `Build from uploaded plan: ${title}`;
}

/**
 * Handle plan revision request from user.
 */
export async function handlePlanRevision(ws, parsed, sessionId) {
  const session = getSession(sessionId);
  if (!session) {
    sendError(ws, 'No active session.');
    return;
  }

  const feedback = parsed.feedback || '';
  if (!feedback.trim()) {
    sendError(ws, 'No feedback provided.');
    return;
  }

  if (!session.currentPlan) {
    sendError(ws, 'No plan to revise.');
    return;
  }

  log.info('Revising plan', { sessionId, feedback: feedback.slice(0, 80) });

  try {
    const revisedPlan = await glueRevisePlan(session.currentPlan, feedback);
    session.currentPlan = revisedPlan;

    // Overwrite plan.md on disk
    if (session.projectDir) {
      try {
        await fs.writeFile(path.join(session.projectDir, 'plan.md'), revisedPlan, 'utf-8');
      } catch (err) {
        log.warn('Failed to overwrite plan.md', { sessionId, error: err.message });
      }
    }

    // Persist after plan revision
    persistSession(sessionId);

    sendToSession(session, ws, 'plan-updated', {
      markdown: revisedPlan,
      projectId: session.projectId,
    });
  } catch (err) {
    log.error('Plan revision failed', { sessionId, error: err.message });
    sendToSession(session, ws, 'error', { message: `Plan revision failed: ${err.message}` });
  }
}

/**
 * Handle plan approval — start building with the plan as the prompt.
 */
export async function handleApprovePlan(ws, sessionId) {
  const session = getSession(sessionId);
  if (!session) {
    sendError(ws, 'No active session.');
    return;
  }

  if (isPipelineCancelled(session)) return;

  if (!session.currentPlan) {
    sendError(ws, 'No plan to approve.');
    return;
  }

  // Guard against double-invocation while a build is already running
  if (session.state === 'running') {
    log.warn('Build already running, ignoring duplicate approve', { sessionId });
    return;
  }

  // A refused build never ran, so approving again right away is a retry,
  // not the duplicate this window guards against.
  const lastFinishedAt = session.lastBuildOutcome?.status === 'rejected'
    ? 0
    : Number(session.lastBuildOutcome?.finishedAt || 0);
  if (lastFinishedAt > 0 && Date.now() - lastFinishedAt < RECENT_PLAN_APPROVAL_WINDOW_MS) {
    log.warn('Ignoring plan approval immediately after build completion', {
      sessionId,
      elapsedMs: Date.now() - lastFinishedAt,
    });
    return;
  }

  log.info('Plan approved, starting build', { sessionId });

  try {
    await startBuildFromQA(ws, session, sessionId, null);
  } catch (err) {
    log.error('Build failed after plan approval', { sessionId, error: err.message });
    await recordPreQueueOutcome(session, ws, err);
  }
}

/**
 * Accept a complete user-provided Markdown plan.md and optionally start the
 * build immediately. This is the no-Q&A path for users who already planned.
 */
export async function handleImportPlan(ws, parsed, sessionId, sessionOverride = null) {
  const session = sessionOverride || getSession(sessionId);
  if (!session) {
    sendError(ws, 'No active session.');
    return;
  }

  if (session.state === 'running') {
    sendError(ws, 'A build is already in progress. Send "stop" to cancel.');
    return;
  }

  let planMarkdown;
  try {
    planMarkdown = normalizeImportedPlanMarkdown(extractImportedPlanMarkdown(parsed));
  } catch (err) {
    sendError(ws, err.message);
    return;
  }

  const originalPrompt = typeof parsed.originalPrompt === 'string' && parsed.originalPrompt.trim()
    ? parsed.originalPrompt.trim()
    : summarizeImportedPlanPrompt(planMarkdown);
  const startImmediately = parsed.startImmediately !== false && parsed.start !== false;
  const heading = planMarkdown.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const appName = heading && !/^(project\s+overview|overview|plan)$/i.test(heading)
    ? heading.slice(0, 80)
    : undefined;

  log.info('Imported plan.md', {
    sessionId,
    chars: planMarkdown.length,
    startImmediately,
  });

  session.originalPrompt = originalPrompt;
  session.currentPlan = planMarkdown;
  session.qaHistory = [];
  session.questionHistory = [];
  session.questionCount = 0;
  session.lastQuestion = null;
  session.state = 'idle';

  if (session.projectDir) {
    try {
      await fs.writeFile(path.join(session.projectDir, 'plan.md'), planMarkdown, 'utf-8');
    } catch (err) {
      log.warn('Failed to write imported plan.md', { sessionId, error: err.message });
    }
  }

  persistSession(sessionId);

  sendToSession(session, ws, 'plan-imported', {
    markdown: planMarkdown,
    projectId: session.projectId,
    appName,
    startImmediately,
  });

  if (!startImmediately) return;

  try {
    await startBuildFromQA(ws, session, sessionId, 'Building from uploaded plan.md...', {
      routingPrompt: `${originalPrompt}\n\n${planMarkdown}`,
    });
  } catch (err) {
    log.error('Build failed after plan import', { sessionId, error: err.message });
    await recordPreQueueOutcome(session, ws, err, { prompt: originalPrompt });
  }
}

/**
 * Refuse early when the queue would refuse anyway, so a build that cannot
 * run does not provision an app backend or spend a summary call first.
 * enqueueBuild still makes the binding decision; a failed pre-check (Redis
 * hiccup) defers to it rather than blocking the build.
 */
async function assertBuildAdmissible(session) {
  assertBuildAdmissionOpen();
  let admission;
  try {
    admission = await checkBuildAdmission({ userId: session.userId || null });
  } catch (error) {
    log.warn('Build admission pre-check unavailable; deferring to enqueue', {
      sessionId: session.sessionId,
      error: error.message,
    });
    return;
  }
  if (admission && admission.allowed === false) throw new BuildQueueAdmissionError(admission);
}

/**
 * Format Q&A history into a build prompt and start the build turn.
 *
 * Any failure before the job is queued is recorded on the session and sent
 * to every socket attached to it, then rethrown for the caller's control
 * flow. Callers must not send it again (see preQueueOutcome.js).
 */
export async function startBuildFromQA(ws, session, sessionId, summary, options = {}) {
  const ownsPendingPipeline = !Number.isFinite(session.pendingPipelineAt);
  if (ownsPendingPipeline) beginPendingPipeline(session);
  try {
    await prepareAndEnqueueBuild(ws, session, sessionId, summary, options);
  } catch (error) {
    if (!isPipelineCancelled(session)) {
      await recordPreQueueOutcome(session, ws, error, { prompt: options.userPrompt });
    }
    throw error;
  } finally {
    if (ownsPendingPipeline) finishPendingPipeline(session);
  }
}

async function prepareAndEnqueueBuild(
  ws,
  session,
  sessionId,
  summary,
  { generateAssistantSummary = true, routingPrompt = null } = {},
) {
  if (isPipelineCancelled(session)) return;
  await assertBuildAdmissible(session);
  if (isPipelineCancelled(session)) return;

  // Provision TrailBase backend if the app needs auth/database
  if (!session.backendUrl) {
    const needsBackend = session.currentPlan
      ? planNeedsBackend(session.currentPlan)
      : detectBackendNeeds(`${session.originalPrompt} ${(session.qaHistory || []).map(q => q.answer).join(' ')}`);
    if (needsBackend) {
      // The capability probe is cached per process, so this costs one
      // request at most every few minutes. A broken admin route must skip
      // provisioning before the user is told a backend is being set up.
      if (!isBackendProvisioningAvailable() || !(await ensureBackendCapability())) {
        log.info('Backend provisioning skipped because the app backend is unavailable', { sessionId });
        sendToSession(session, ws, 'progress', { message: 'Building frontend only — app backend is unavailable...', data: 'Backend skipped' });
      } else {
        try {
          sendToSession(session, ws, 'progress', { message: 'Setting up your app backend...', data: 'Provisioning backend' });
          const backend = await provisionBackend(session.projectId);
          session.backendUrl = backend.publicUrl;
          log.info('Backend provisioned', { sessionId, url: backend.publicUrl });
          sendToSession(session, ws, 'progress', { message: 'Backend ready — starting build...', data: 'Backend provisioned' });
        } catch (err) {
          log.warn('Backend provisioning failed, continuing without', { sessionId, error: err.message });
          sendToSession(session, ws, 'progress', { message: 'Continuing without backend — building frontend only...', data: 'Backend skipped' });
        }
      }
    }
  }

  if (isPipelineCancelled(session)) return;

  // Use the approved plan as the build prompt when available
  let formattedPrompt;

  if (session.currentPlan) {
    formattedPrompt = `Build this project. Follow the approved plan exactly.

Original request: "${session.originalPrompt}"

${session.currentPlan}

Treat the plan as the requirements, not a mandate to create one file per feature. Start with the smallest coherent primary experience. When the entry page imports local components or stores, create those dependencies first and switch the live entry page to them only after they exist. Split code only for real reuse, a separate route, or a genuinely unwieldy file. Implement every listed feature. Follow the design direction from the plan — pick distinctive fonts, a cohesive color palette, and purposeful animations.

Keep going until every file is written and the project is complete. Do not stop after partial work. Do not re-read files you just wrote. Sandbox constraints are in the Platform notes of AGENTS.md.`;
  } else {
    const qaText = session.qaHistory
      .map((qa, i) => `Q${i + 1}: ${qa.questionText}\nA${i + 1}: ${qa.answer}`)
      .join('\n\n');

    formattedPrompt = `Build this project based on the user's preferences below.

Original request: "${session.originalPrompt}"

${qaText}

${summary ? `Summary: ${summary}` : ''}

Start with the smallest coherent primary experience: the entry file, its stylesheet, and at most 1-2 supporting modules unless a separate route or genuine reuse requires more. When the entry page imports local components or stores, create those dependencies first and switch the live entry page to them only after they exist. Do not create one-off component, data, hook, helper, or style-guide files for each section.

This is a direct initial build. Do not call \`propose_plan\`, \`task_create\`, \`task_update\`, or \`task_list\`; edit the app instead.

Keep going until the requested experience is complete. Do not stop after partial work. Do not re-read files you just wrote. Sandbox constraints are in the Platform notes of AGENTS.md.`;
  }

  // Send task-confirmed
  sendToSession(session, ws, 'task-confirmed', {
    data: {
      title: 'Task confirmed',
      subtitle: summary || 'Building your project...',
    },
  });
  sendToSession(session, ws, 'progress', {
    message: summary || 'Preparing build...',
    data: 'Preparing build',
  });

  // Generate smart assistant summary via Glue, fallback to hardcoded
  let summaryData = {
    keyFeatures: session.qaHistory.map((qa) => qa.answer).slice(0, 7),
    designApproach: ['Responsive design', 'CSS animations', 'Modern web stack'],
    structure: ['Project files determined by chosen tech stack'],
  };

  if (generateAssistantSummary && isGlueAvailable()) {
    try {
      summaryData = await glueBuildSummary(
        session.qaHistory, session.originalPrompt, session.currentPlan, session.scaffoldId,
      );
    } catch (err) {
      log.warn('Glue build summary failed, using defaults', { sessionId, error: err.message });
    }
  }

  if (isPipelineCancelled(session)) return;

  sendToSession(session, ws, 'assistant-summary', summaryData);

  // Write AGENTS.md so Codex CLI has full project context as system instructions
  try {
    await writeAgentsMd(session);
  } catch (err) {
    log.error('Failed to write AGENTS.md', { sessionId, error: err.message });
    // Non-fatal — the build can still proceed without AGENTS.md, but the AI
    // will lack project context. Log prominently so it's visible in debugging.
  }

  if (isPipelineCancelled(session)) return;

  // Debug: log initial build prompt when DEBUG_PROMPTS is set
  if (flag('DEBUG_PROMPTS', false)) {
    console.log('\n' + '='.repeat(80));
    console.log('DEBUG PROMPTS — INITIAL BUILD PROMPT (from Q&A)');
    console.log('='.repeat(80));
    console.log(formattedPrompt);
    console.log('='.repeat(80));
    console.log(`AGENTS.md path: ${session.projectDir}/AGENTS.md`);
    console.log('='.repeat(80) + '\n');
  }

  // Resolve the scaffold template before handing off to the build turn.
  // Expert mode will override this by setting session.scaffoldId directly
  // from the UI dropdown before the build starts — so only resolve here
  // when the user hasn't already made an explicit choice.
  if (!session.scaffoldId) {
    // Routing reads the USER's words only: the prompt and answers, never a
    // generated plan. That plan is LLM prose that routinely says "vanilla JS
    // + Three.js", and that phrasing counts as an explicit framework mention —
    // which sent 3D game prompts to scaffold-vanilla even though the genre
    // had picked a skeleton. An uploaded plan IS the user's words, so the
    // import path passes it in as routingPrompt. One call on the same inputs
    // as the plan and build-preparation stages, so the router's cache answers
    // for all three instead of paying three times.
    const { scaffoldId, reason } = await resolveScaffoldFromQA(
      routingPrompt || session.originalPrompt,
      session.qaHistory || [],
    );
    session.scaffoldId = scaffoldId;
    log.info('Resolved scaffoldId from prompt and Q&A', { sessionId, scaffoldId, reason });
  }

  // Run the build turn
  try {
    if (isPipelineCancelled(session)) return;
    markBuildQueued(session);
    const queuedJob = await enqueueBuild(session.sessionId, formattedPrompt, {
      userId: session.userId,
      trafficClass: ws._isQaSession === true ? 'qa' : 'organic',
    });
    if (isPipelineCancelled(session)) {
      try { await queuedJob.remove(); } catch { await cancelBuildJobs(session.sessionId); }
      return;
    }
    let queuedMessage = 'Build queued — starting shortly...';
    let queueStatus = null;
    try {
      const counts = await getBuildQueueStats();
      queueStatus = summarizeBuildQueueStatus(counts);
      queuedMessage = queueStatus.message;
    } catch (statsError) {
      log.warn('Failed to read build queue stats after enqueue', { sessionId, error: statsError.message });
    }
    // A free worker can start and reject a build (for example, no credits)
    // before enqueueBuild resolves. Do not overwrite that terminal event with
    // a late queued progress update.
    if (session.buildQueued) {
      markBuildQueued(session, queuedMessage, queueStatus || {});
      sendToSession(session, ws, 'progress', {
        message: queuedMessage,
        data: queueStatus?.queued === false ? 'Build starting' : 'Build queued',
        ...(queueStatus || {}),
      });
      if (queueStatus?.queued !== false) watchQueuedBuildPosition({ job: queuedJob, session });
    }
  } catch (error) {
    log.error('Build turn failed', { sessionId, error: error.message });
    throw error; // startBuildFromQA records and delivers it
  }

}
