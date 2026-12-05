'use client';

/**
 * Build tasks state — drives the build pane's task panel.
 *
 * Backed by WS events `build-task-created`, `build-task-updated`, and
 * `build-task-list-snapshot`. The backend's `agent/taskStore.js` is the
 * source of truth; this hook just mirrors it for rendering.
 *
 * Status transitions: pending → in_progress → completed (or → deleted).
 * The active task — the most recently transitioned to `in_progress` —
 * is highlighted in the UI with a spinner showing its `activeForm`.
 */

import { useCallback, useState } from 'react';

export type BuildTaskStatus = 'pending' | 'in_progress' | 'completed' | 'deleted';

export interface BuildTask {
  id: string;
  subject: string;
  description: string;
  activeForm: string;
  status: BuildTaskStatus;
  createdAt: number;
  updatedAt: number;
  // 'frontier' = AI created it via task_create. 'glue' = pre-populated
  // from the plan by the platform. Used for UI affordance only (e.g.
  // ghost styling on glue tasks until the AI confirms).
  source?: 'frontier' | 'glue';
}

interface BuildTaskUpdate {
  taskId: string;
  updates?: Partial<Pick<BuildTask, 'subject' | 'description' | 'activeForm' | 'status'>>;
  statusChange?: { from: BuildTaskStatus; to: BuildTaskStatus } | null;
}

export function useBuildTasks() {
  const [tasks, setTasks] = useState<BuildTask[]>([]);

  const resetTasks = useCallback(() => {
    setTasks([]);
  }, []);

  // Handlers accept `unknown` because they wire into useWebSocket's
  // generic event bus. We narrow inline rather than at the boundary so
  // the bus stays decoupled from per-feature payload shapes.
  const handleBuildTaskCreated = useCallback((data: unknown) => {
    const payload = data as { task?: BuildTask } | null;
    const task = payload?.task;
    if (!task?.id) return;
    setTasks((prev) => {
      // Defensive — if the same id arrives twice, keep the latest.
      if (prev.some((t) => t.id === task.id)) {
        return prev.map((t) => (t.id === task.id ? task : t));
      }
      return [...prev, task];
    });
  }, []);

  const handleBuildTaskUpdated = useCallback((data: unknown) => {
    const payload = data as BuildTaskUpdate | null;
    if (!payload?.taskId) return;
    setTasks((prev) => {
      const next: BuildTask[] = [];
      for (const t of prev) {
        if (t.id !== payload.taskId) {
          next.push(t);
          continue;
        }
        // Status='deleted' tombstone — drop the task. Frontend mirrors
        // backend's behavior so status stays consistent.
        if (payload.updates?.status === 'deleted') continue;
        next.push({ ...t, ...(payload.updates ?? {}), updatedAt: Date.now() });
      }
      return next;
    });
  }, []);

  const handleBuildTaskListSnapshot = useCallback((data: unknown) => {
    const payload = data as { tasks?: BuildTask[] } | null;
    if (!Array.isArray(payload?.tasks)) return;
    setTasks(payload.tasks);
  }, []);

  /**
   * The "active" task is whichever in_progress task is most recently
   * updated. Fallback: the first pending task. If none, returns null.
   */
  const activeTask = pickActive(tasks);

  return {
    tasks,
    activeTask,
    resetTasks,
    handleBuildTaskCreated,
    handleBuildTaskUpdated,
    handleBuildTaskListSnapshot,
  };
}

function pickActive(tasks: BuildTask[]): BuildTask | null {
  const inProgress = tasks
    .filter((t) => t.status === 'in_progress')
    .sort((a, b) => b.updatedAt - a.updatedAt);
  if (inProgress.length > 0) return inProgress[0] ?? null;
  const firstPending = tasks.find((t) => t.status === 'pending');
  return firstPending ?? null;
}
