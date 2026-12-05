"use client";

/**
 * BuildTasksPanel — the live task list shown in the build pane during a build.
 *
 * Layout: an active task card pinned at the top with a soft pulsing
 * indicator, then completed tasks (✓) and pending tasks (○) listed below.
 *
 * The active card's spinner shows the task's `activeForm` (present-
 * continuous string) — that's the "what's happening right now" surface
 * the user actually reads.
 *
 * Empty state: returns null. Caller is responsible for deciding whether
 * to render this panel at all (we don't want a "no tasks yet" placeholder
 * — that's noise).
 */

import { Box, Stack, Text, Group } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ColorScheme } from "../types";
import type { BuildTask } from "../hooks/useBuildTasks";

interface BuildTasksPanelProps {
  tasks: BuildTask[];
  activeTask: BuildTask | null;
  colors: ColorScheme;
  isDark: boolean;
  showHeader?: boolean;
  withBorder?: boolean;
}

export function BuildTasksPanel({
  tasks,
  activeTask,
  colors,
  isDark,
  showHeader = true,
  withBorder = true,
}: BuildTasksPanelProps) {
  const t = useTranslations("workspace.liveBuild");
  // Filter out 'deleted' defensively — backend already drops them, but
  // belt-and-suspenders so a stale render never shows a tombstone.
  const visible = tasks.filter((t) => t.status !== "deleted");
  if (visible.length === 0) return null;

  // Order: completed tasks on top (oldest-first so they read in natural
  // sequence), then active task, then pending tasks at the bottom.
  const completed = visible
    .filter((t) => t.status === "completed")
    .sort((a, b) => a.updatedAt - b.updatedAt);
  const runningTask = activeTask?.status === 'in_progress' ? activeTask : null;
  const others = visible.filter(
    (t) => t.status !== "completed" && t.id !== runningTask?.id,
  );

  return (
    <Box
      style={{
        padding: "14px 16px",
        borderBottom: withBorder ? `1px solid ${colors.border}` : "none",
        background: colors.panelBg,
      }}
    >
      {showHeader && (
        <Text
          size="xs"
          fw={600}
          c={colors.textSecondary}
          tt="uppercase"
          style={{ letterSpacing: 0, marginBottom: 10 }}
        >
          {t("tasksTitle", {
            completed: completed.length,
            total: visible.length,
          })}
        </Text>
      )}

      <Stack gap={6}>
        {completed.map((t) => (
          <TaskRow key={t.id} task={t} colors={colors} state="completed" />
        ))}

        {runningTask && (
          <ActiveTaskCard task={runningTask} colors={colors} isDark={isDark} />
        )}

        {others.map((t) => (
          <TaskRow key={t.id} task={t} colors={colors} state="pending" />
        ))}
      </Stack>

      <KeyframeStyles />
    </Box>
  );
}

/* ─── Active task card ─────────────────────────────────────────────── */

interface ActiveTaskCardProps {
  task: BuildTask;
  colors: ColorScheme;
  isDark: boolean;
}

function ActiveTaskCard({ task, colors, isDark }: ActiveTaskCardProps) {
  return (
    <Box
      style={{
        padding: "10px 12px",
        background: isDark
          ? "rgba(59, 130, 246, 0.10)"
          : "rgba(37, 99, 235, 0.06)",
        border: `1px solid ${colors.accentBorder}`,
        borderRadius: 8,
        display: "flex",
        alignItems: "center",
        gap: 10,
        animation: "buildTaskPulse 2.4s ease-in-out infinite",
      }}
    >
      <Spinner color={colors.accent} />
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" fw={500} c={colors.text} truncate>
          {task.activeForm}
        </Text>
        <Text size="xs" c={colors.textSecondary} truncate>
          {task.subject}
        </Text>
      </Box>
    </Box>
  );
}

/* ─── Plain task row (pending / completed) ─────────────────────────── */

interface TaskRowProps {
  task: BuildTask;
  colors: ColorScheme;
  state: "pending" | "completed";
}

function TaskRow({ task, colors, state }: TaskRowProps) {
  const isCompleted = state === "completed";
  const checkColor = isCompleted ? "#22c55e" : colors.textMuted;
  const labelColor = isCompleted ? colors.textSecondary : colors.text;

  return (
    <Group
      gap={10}
      align="center"
      wrap="nowrap"
      style={{
        padding: "4px 12px",
        // Subtle entry animation for newly-added tasks (mostly visible
        // on the FIRST few completed checks as they slide in).
        animation: "buildTaskEnter 280ms ease-out",
      }}
    >
      <Box
        component="span"
        aria-hidden
        style={{
          width: 16,
          height: 16,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          color: checkColor,
          fontSize: 13,
          fontWeight: 600,
          flexShrink: 0,
        }}
      >
        {isCompleted ? "✓" : "○"}
      </Box>
      <Text
        size="sm"
        c={labelColor}
        truncate
        style={{
          textDecoration: isCompleted ? "line-through" : undefined,
          textDecorationColor: colors.border,
          flex: 1,
          minWidth: 0,
        }}
        title={task.description}
      >
        {task.subject}
      </Text>
    </Group>
  );
}

/* ─── Spinner (CSS-only) ───────────────────────────────────────────── */

function Spinner({ color }: { color: string }) {
  return (
    <Box
      style={{
        width: 14,
        height: 14,
        border: `2px solid transparent`,
        borderTopColor: color,
        borderRightColor: color,
        borderRadius: "50%",
        animation: "buildTaskSpin 0.9s linear infinite",
        flexShrink: 0,
      }}
    />
  );
}

/* ─── Inline keyframes (one-shot) ──────────────────────────────────── */

function KeyframeStyles() {
  // Inline because the panel is the only consumer; avoids touching
  // global CSS for v1. If we add more components that need these
  // animations, lift them to a shared stylesheet.
  return (
    <style>{`
      @keyframes buildTaskPulse {
        0%, 100% { box-shadow: 0 0 0 0 rgba(59, 130, 246, 0); }
        50% { box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.10); }
      }
      @keyframes buildTaskSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      @keyframes buildTaskEnter {
        from { opacity: 0; transform: translateY(-3px); }
        to { opacity: 1; transform: translateY(0); }
      }
    `}</style>
  );
}
