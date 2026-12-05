/**
 * Build-session tools: the visible task list, propose_plan, ask_user and
 * save_memory — the tools that talk to the user or persist beyond one turn.
 */

import { writeFileNoFollow } from './shared.js';
import { createTask, updateTask, listTasks } from '../taskStore.js';

/** Settles an ask_user question that a newer question replaced. */
const SUPERSEDED_ANSWER = Symbol('ask_user superseded');

export function createSessionTools(ctx) {
  const { projectId, session, sendAll, log } = ctx;

  return {
    /**
     * Create a visible build task for the right-panel task list.
     */
    async task_create({ subject, description, activeForm }) {
      if (!session) return 'Error: task_create is unavailable outside a build session.';

      try {
        const task = createTask(session, sendAll, { subject, description, activeForm });
        return `Created task ${task.id}: ${task.subject}`;
      } catch (err) {
        return `Error creating task: ${err.message}`;
      }
    },

    /**
     * Update a visible build task.
     */
    async task_update({ taskId, subject, description, activeForm, status }) {
      if (!session) return 'Error: task_update is unavailable outside a build session.';

      const result = updateTask(session, sendAll, { taskId, subject, description, activeForm, status });
      if (!result.ok) return `Error updating task: ${result.error}`;
      if (result.noChange) return `Task ${taskId} unchanged.`;
      const statusText = result.statusChange
        ? ` (${result.statusChange.from} -> ${result.statusChange.to})`
        : '';
      return `Updated task ${taskId}${statusText}: ${result.task.subject}`;
    },

    /**
     * List visible build tasks.
     */
    async task_list() {
      if (!session) return 'Error: task_list is unavailable outside a build session.';

      const tasks = listTasks(session);
      if (tasks.length === 0) return 'No build tasks yet.';
      return JSON.stringify(tasks, null, 2);
    },

    /**
     * Share an implementation plan with the user before writing code. Surfaces
     * in the workspace Plan tab (reusing the 'plan-generated' event) and saves
     * plan.md. Non-blocking: the build continues; the user can revise/comment,
     * which arrives as follow-up guidance.
     */
    async propose_plan({ title, plan }) {
      if (!session) return 'Error: propose_plan is unavailable outside a build session.';
      if (!plan || typeof plan !== 'string' || !plan.trim()) {
        return 'Error: propose_plan requires a non-empty markdown plan.';
      }
      const markdown = plan.trim();
      session.currentPlan = markdown;
      // Persist plan.md so it survives and the task tools can map to it.
      try {
        if (session.projectDir) {
          await writeFileNoFollow(session.projectDir, 'plan.md', markdown);
        }
      } catch (err) {
        log.warn('propose_plan: failed to write plan.md', { error: err.message });
      }
      // Surface it in the user's Plan tab (same event the Q&A flow uses).
      if (typeof sendAll === 'function') {
        sendAll('plan-generated', {
          markdown,
          projectId,
          title: (title || '').slice(0, 80) || undefined,
          source: 'agent',
        });
      }
      return 'Plan shared with the user (Plan tab) and saved to plan.md. Continue with the implementation now; do not wait. Map your task_create tasks to these steps.';
    },

    /**
     * Ask the user a clarifying question mid-build and BLOCK until they answer.
     * Use sparingly — only when a genuine fork would otherwise force a guess
     * you'd likely get wrong (auth method, payment vs free, data model choice).
     * The user always also gets a free-text "Other", so 2-4 likely options is
     * enough. If nobody answers within the time limit, the build proceeds with
     * a best-effort assumption rather than hanging.
     */
    async ask_user({ question, options }) {
      if (!session) return 'Error: ask_user is unavailable outside a build session.';
      const q = String(question || '').trim();
      if (!q) return 'Error: ask_user requires a non-empty question.';
      const opts = Array.isArray(options)
        ? options.map((o) => String(o || '').trim()).filter(Boolean).slice(0, 6)
        : [];
      if (opts.length < 2) {
        return 'Error: ask_user needs at least 2 options. Phrase the fork as 2-4 short choices; the user also gets a free-text "Other".';
      }
      if (typeof sendAll !== 'function') {
        return 'Cannot reach the user right now. Proceed with your best assumption and note it in your summary.';
      }

      const ASK_USER_TIMEOUT_MS = 4 * 60_000;
      // Only one question can await an answer. Release an earlier one now:
      // its timer no longer matches the pending id, so it would never settle.
      const superseded = session.pendingAgentQuestion;
      if (superseded) {
        clearTimeout(superseded.timer);
        session.pendingAgentQuestion = null;
        superseded.resolve(SUPERSEDED_ANSWER);
      }
      session._askCounter = (session._askCounter || 0) + 1;
      const questionId = `ask-${session._askCounter}`;
      sendAll('agent-question', { questionId, question: q, options: opts });

      const answer = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (session.pendingAgentQuestion?.questionId === questionId) {
            session.pendingAgentQuestion = null;
            resolve(null);
          }
        }, ASK_USER_TIMEOUT_MS);
        if (typeof timer.unref === 'function') timer.unref();
        session.pendingAgentQuestion = { questionId, resolve, timer };
      });
      if (answer === SUPERSEDED_ANSWER) {
        return 'This question was replaced by a newer question before the user answered. Proceed with your best assumption and note it in your summary.';
      }
      if (answer == null) {
        return 'No answer from the user within the time limit. Proceed with your best assumption and note the choice you made in your summary.';
      }
      return `The user answered: ${answer}`;
    },

    /**
     * Save a durable memory — a user preference (follows the user across all
     * their projects) or a project-specific gotcha. Writes via memoryManager
     * (the agent can't write .codebase/ directly; this is the safe path).
     */
    async save_memory({ scope, type, description, body }) {
      if (!description || !body || typeof body !== 'string' || !body.trim()) {
        return 'Error: save_memory needs a short description and a non-empty body.';
      }
      // Memory bodies re-enter the system prompt on every future build (and,
      // for user scope, on every project) — an uncapped, unsanitized body was
      // a persistent prompt-injection channel, and one oversized entry used
      // to silently disable ALL memory (audit B3). Cap hard and sanitize.
      const MAX_MEMORY_BODY_CHARS = 2_000;
      if (body.trim().length > MAX_MEMORY_BODY_CHARS) {
        return `Error: memory body is ${body.trim().length} chars — keep memories under ${MAX_MEMORY_BODY_CHARS}. Save the durable insight, not a transcript.`;
      }
      const { sanitize } = await import('../promptSanitizer.js');
      const mem = {
        type: type || (scope === 'user' ? 'preference' : 'gotcha'),
        description: sanitize(String(description)).text.slice(0, 60),
        body: sanitize(body.trim()).text,
      };
      try {
        const { saveMemory, saveUserMemory } = await import('../memoryManager.js');
        if (scope === 'user') {
          if (!session?.userId) {
            // Anonymous session — fall back to project memory so nothing is lost.
            if (!session?.projectDir) return 'Could not save: no user identity and no project to fall back to.';
            await saveMemory(session.projectDir, mem);
            return `Saved to this project's memory (no signed-in user to attach a personal preference to).`;
          }
          const saved = await saveUserMemory(session.userId, mem);
          return saved
            ? `Saved to your memory — I'll remember "${mem.description}" across your projects.`
            : 'Could not save user memory.';
        }
        if (!session?.projectDir) return 'Could not save: no project directory bound.';
        await saveMemory(session.projectDir, mem);
        return `Saved to this project's memory: "${mem.description}".`;
      } catch (err) {
        log.warn('save_memory failed', { error: err.message });
        return `Could not save memory: ${err.message}`;
      }
    },
  };
}
