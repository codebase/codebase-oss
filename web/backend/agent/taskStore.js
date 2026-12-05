/**
 * Task store — the in-memory list of build tasks attached to a session.
 *
 * Powers the build pane's task panel: each task has a status that flows
 * pending → in_progress → completed. Tools `task_create`, `task_update`,
 * and `task_list` mutate this store and emit WS events the frontend
 * renders as cards.
 *
 * Design notes:
 *   - State lives on the build run (`run.tasks`, agent/buildRun.js), so it
 *     lasts exactly one build. No DB write — tasks are ephemeral
 *     build-progress UI, not durable artifacts.
 *   - WS events: `build-task-created`, `build-task-updated`, `build-task-list-snapshot`.
 *     The frontend treats `build-task-list-snapshot` as authoritative on
 *     reconnect; create/update events are deltas.
 *   - Field caps mirror the tool schema so the model can't push a 5KB
 *     subject and break rendering.
 *   - Glue ghost-tasks (in `glueClient.js`) are the safety net: at
 *     build start, if the frontier hasn't created any tasks within the
 *     first few tool calls, Glue parses plan.md and creates 3-5 ghost
 *     tasks itself. The frontier then transitions them via task_update.
 *     The panel populates regardless of frontier discipline.
 */

import { buildRunFor } from './buildRun.js';

const VALID_STATUSES = new Set(['pending', 'in_progress', 'completed', 'deleted']);
const SUBJECT_MAX = 80;
const DESCRIPTION_MAX = 300;
const ACTIVE_FORM_MAX = 60;

/**
 * Truncate a string to a max length with ellipsis. Keeps the UI tidy
 * regardless of what the model emits.
 */
function clamp(s, max) {
  if (typeof s !== 'string') return undefined;
  const t = s.trim();
  if (t.length <= max) return t;
  return t.slice(0, max - 1) + '…';
}

/**
 * Generate a short stable task id. Built from the session id + an
 * incrementing counter so ids are predictable in a given session.
 */
function nextTaskId(run) {
  if (typeof run.taskCounter !== 'number') run.taskCounter = 0;
  run.taskCounter += 1;
  return `t${run.taskCounter}`;
}

/**
 * The task list of the session's build run (an empty, detached list when no
 * build is in flight).
 * @param {object} session
 * @returns {Array} run.tasks (always an array after this returns)
 */
export function ensureTaskList(session) {
  const run = buildRunFor(session);
  if (!run) return [];
  if (!Array.isArray(run.tasks)) run.tasks = [];
  return run.tasks;
}

/**
 * Create a new task. Returns the created Task or throws on bad input.
 *
 * Emits a `build-task-created` WS event with the full task object.
 *
 * @param {object} session
 * @param {function} sendAll - WS broadcaster (type, payload) → void
 * @param {object} input
 * @param {string} input.subject
 * @param {string} input.description
 * @param {string} [input.activeForm]
 * @returns {object} task
 */
export function createTask(session, sendAll, { subject, description, activeForm } = {}) {
  const tasks = ensureTaskList(session);
  const run = buildRunFor(session);
  const cleanSubject = clamp(subject, SUBJECT_MAX);
  if (!cleanSubject) throw new Error('subject is required');
  const cleanDescription = clamp(description, DESCRIPTION_MAX) || cleanSubject;
  const cleanActiveForm = clamp(activeForm, ACTIVE_FORM_MAX) || cleanSubject;

  const task = {
    id: nextTaskId(run ?? {}),
    subject: cleanSubject,
    description: cleanDescription,
    activeForm: cleanActiveForm,
    status: 'pending',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    source: 'frontier',
  };
  tasks.push(task);
  if (typeof sendAll === 'function') sendAll('build-task-created', { task });
  return task;
}

/**
 * Update a task in place. Returns { ok, task, statusChange }.
 *
 * Emits a `build-task-updated` WS event with the delta.
 *
 * @param {object} session
 * @param {function} sendAll
 * @param {object} input
 * @param {string} input.taskId
 * @param {string} [input.subject]
 * @param {string} [input.description]
 * @param {string} [input.activeForm]
 * @param {string} [input.status]
 */
export function updateTask(session, sendAll, { taskId, subject, description, activeForm, status } = {}) {
  const tasks = ensureTaskList(session);
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return { ok: false, error: `Task ${taskId} not found` };

  const updates = {};
  let statusChange = null;

  if (subject !== undefined) {
    const c = clamp(subject, SUBJECT_MAX);
    if (c && c !== task.subject) updates.subject = c;
  }
  if (description !== undefined) {
    const c = clamp(description, DESCRIPTION_MAX);
    if (c && c !== task.description) updates.description = c;
  }
  if (activeForm !== undefined) {
    const c = clamp(activeForm, ACTIVE_FORM_MAX);
    if (c && c !== task.activeForm) updates.activeForm = c;
  }
  if (status !== undefined) {
    if (!VALID_STATUSES.has(status)) {
      return { ok: false, error: `Invalid status '${status}'. Valid: ${[...VALID_STATUSES].join(', ')}` };
    }
    if (status !== task.status) {
      statusChange = { from: task.status, to: status };
      updates.status = status;
    }
  }

  if (Object.keys(updates).length === 0) {
    return { ok: true, task, statusChange: null, noChange: true };
  }

  Object.assign(task, updates);
  task.updatedAt = Date.now();

  // 'deleted' is a tombstone: drop the task from the list entirely so
  // the frontend can simply remove it. We still emit the update event
  // so the UI can animate the removal.
  if (updates.status === 'deleted') {
    const run = buildRunFor(session);
    if (run) run.tasks = tasks.filter((t) => t.id !== taskId);
  }

  if (typeof sendAll === 'function') {
    sendAll('build-task-updated', { taskId, updates, statusChange });
  }
  return { ok: true, task, statusChange };
}

/**
 * Return a defensive copy of the task list — caller can't mutate the
 * run's tasks via the return value.
 */
export function listTasks(session) {
  return ensureTaskList(session).map((t) => ({ ...t }));
}

/**
 * Snapshot all tasks — used on session reconnect / build start to
 * sync the frontend's view in one event.
 */
export function broadcastSnapshot(session, sendAll) {
  if (typeof sendAll !== 'function') return;
  sendAll('build-task-list-snapshot', { tasks: ensureTaskList(session) });
}

/**
 * Reset the list (e.g. on new build session). Emits a snapshot so
 * the frontend clears its panel.
 */
export function resetTasks(session, sendAll) {
  const run = buildRunFor(session);
  if (run) {
    run.tasks = [];
    run.taskCounter = 0;
  }
  if (typeof sendAll === 'function') sendAll('build-task-list-snapshot', { tasks: [] });
}
