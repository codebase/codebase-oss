"use client";

import { useState, type ReactNode, type RefObject } from "react";
import dynamic from 'next/dynamic';
import { Box, Button, SegmentedControl, Text } from "@mantine/core";
import { IconBolt, IconDeviceGamepad2, IconChartDots3, IconList } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { ColorScheme, BuildLogEntry, BuildOutcome, ToolExecution } from "../types";
import type { PreviewError, ValidatorError } from "../hooks/usePreview";
import type { BuildTask } from "../hooks/useBuildTasks";
import type { NarratorMessage } from "../hooks/useBuildNarrator";
import { BuildTasksPanel } from "./BuildTasksPanel";
import { BuildNarratorChat } from "./BuildNarratorChat";
import { LiveStatusLine } from "./LiveStatusLine";
import { getBuildTerminalLabel, isUnsuccessfulBuildOutcome } from "./buildOutcomeStatus";

const BuildFileMap = dynamic(() => import('./BuildFileMap'), { ssr: false });

export interface LiveBuildingViewProps {
  colors: ColorScheme;
  currentProgressStep: string;
  buildLog: BuildLogEntry[];
  latestNarration?: string;
  /** Set while Glue is generating the plan — swaps the empty-state copy. */
  planLoading?: boolean;
  /** Build pane v1: live task list driven by frontier's task_create/update. */
  tasks?: BuildTask[];
  activeTask?: BuildTask | null;
  isDark?: boolean;
  /** Build pane v2: narrator chat messages from Glue narrations. */
  narratorMessages?: NarratorMessage[];
  previewError?: ValidatorError | null;
  previewErrors?: PreviewError[];
  isGenerating?: boolean;
  buildCompleted?: boolean;
  buildOutcome?: BuildOutcome;
  stopMessage?: string | null;
  /** Running credits spent this build (live, from the backend). */
  creditsSpent?: number;
  /** Files currently visible in the workspace, including the prepared scaffold. */
  projectFileCount?: number;
  toolExecutions?: ToolExecution[];
  onOpenFile?: (path: string) => void;
  onPlayDebugProtocol?: () => void;
}

export function LiveBuildingView({
  colors,
  buildLog,
  planLoading,
  tasks,
  activeTask,
  isDark = false,
  narratorMessages,
  latestNarration,
  currentProgressStep,
  previewError,
  previewErrors = [],
  isGenerating = false,
  buildCompleted = false,
  buildOutcome = null,
  stopMessage = null,
  creditsSpent = 0,
  projectFileCount = 0,
  toolExecutions = [],
  onOpenFile,
  onPlayDebugProtocol,
}: LiveBuildingViewProps) {
  const t = useTranslations("workspace.liveBuild");
  const [view, setView] = useState('map');

  const visibleTasks = tasks?.filter((t) => t.status !== "deleted") ?? [];
  const completedTaskCount = visibleTasks.filter(
    (t) => t.status === "completed",
  ).length;
  const hasTasks = visibleTasks.length > 0;
  const hasNarration =
    narratorMessages !== undefined && narratorMessages.length > 0;
  const hasAnyBuildActivity =
    hasTasks || hasNarration || !!latestNarration || (buildLog?.length ?? 0) > 0;
  const activity = (buildLog ?? []).filter((entry) => entry.type !== 'tokens' && entry.status !== 'narration' && !(entry.type === 'info' && entry.text === 'Done')).slice(-40).reverse();

  const liveEntry = (buildLog ?? []).slice().reverse().find((e) => e.status === "running");
  const liveAction = liveEntry?.text ?? (currentProgressStep || null);

  // Consolidated status-bar metrics — real signals, not generic "status".
  const log = buildLog ?? [];
  const fileCount = getVisibleBuildFileCount(log, projectFileCount);
  const errorCount = log.filter((e) => e.type === "error").length + (previewError ? 1 : 0) + previewErrors.length;
  const startedAt = log[0]?.time ? new Date(log[0].time).getTime() : null;
  const metrics = `${fileCount} file${fileCount === 1 ? "" : "s"} · ${errorCount} error${errorCount === 1 ? "" : "s"}${creditsSpent > 0 ? ` · ${creditsSpent} cr` : ""}`;
  const buildFailed = isUnsuccessfulBuildOutcome(buildOutcome);
  const terminalLabel = getBuildTerminalLabel(buildOutcome, buildCompleted);

  return (
    <Box
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "auto",
        minHeight: 0,
        overflow: "hidden",
        backgroundColor: colors.panelBg,
        display: "grid",
        gridTemplateRows: hasTasks
          ? view === 'map' ? "auto minmax(90px, 1fr) minmax(0, 3fr)" : "auto minmax(0, 2fr) minmax(0, 1fr)"
          : "auto minmax(0, 1fr)",
      }}
    >
      {/* Consolidated status bar: live action + elapsed + files/errors while
          building; a one-line summary when idle/complete. */}
      <Box
        data-testid="build-status-bar"
        style={{
          minHeight: 37,
          padding: "8px 12px",
          borderBottom: `1px solid ${colors.border}`,
          background: colors.panelBg,
          display: "flex",
          alignItems: "center",
        }}
      >
        {isGenerating ? (
          <Box
            style={{
              display: "flex",
              alignItems: "center",
              width: "100%",
              minWidth: 0,
              gap: 10,
            }}
          >
            <Box style={{ minWidth: 0, flex: 1 }}>
              <LiveStatusLine active startedAt={startedAt} currentAction={liveAction} metrics={metrics} isDark={isDark} accent={colors.accent} compact />
            </Box>
            {onPlayDebugProtocol && (
              <Button
                size="compact-xs"
                variant="subtle"
                leftSection={<IconDeviceGamepad2 size={14} />}
                onClick={onPlayDebugProtocol}
                style={{
                  flexShrink: 0,
                  color: colors.accent,
                  fontWeight: 700,
                }}
              >
                Play while it builds
              </Button>
            )}
          </Box>
        ) : (
          <Box style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: 12 }}>
            <Text size="sm" fw={600} c={buildFailed || errorCount > 0 ? "#ef4444" : colors.text} truncate>
              {terminalLabel ? `${buildFailed ? "" : "✓ "}${terminalLabel}` : stopMessage ? stopMessage : planLoading ? t("draftingPlan") : t("waitingToStart")}
            </Text>
            {(buildLog?.length ?? 0) > 0 && (
              <Text size="xs" c={colors.textMuted} style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{metrics}</Text>
            )}
          </Box>
        )}
      </Box>

      {/* Empty-state centered in the panel before any feed entries arrive */}
      {!hasAnyBuildActivity && view === 'activity' && (
        <Box
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "60px 20px",
            pointerEvents: "none",
          }}
        >
          <Box style={{ opacity: 0.3 }}>
            <IconBolt
              size={32}
              style={{
                color: colors.accent,
                marginBottom: 12,
                display: "block",
                marginInline: "auto",
              }}
            />
          </Box>
          <Text size="sm" fw={500} c="dimmed">
            {planLoading ? t("draftingPlan") : t("waitingToStart")}
          </Text>
          <Text size="xs" c="dimmed" mt={4} style={{ opacity: 0.5 }}>
            {planLoading ? t("switchingToPlan") : t("activityWillAppear")}
          </Text>
        </Box>
      )}

      {/* Only show a checklist when the build emitted real task state. */}
      {hasTasks && tasks && (
        <BuildPaneSection
          title={t("tasksTitle", {
            completed: completedTaskCount,
            total: visibleTasks.length,
          })}
          colors={colors}
        >
          <BuildTasksPanel
            tasks={tasks}
            activeTask={activeTask ?? null}
            colors={colors}
            isDark={isDark}
            showHeader={false}
            withBorder={false}
          />
        </BuildPaneSection>
      )}

      {/* Prefer narration; keep concrete tool activity visible when quiet. */}
      <BuildPaneSection title={view === 'map' ? 'File map' : t("codebase")} colors={colors} borderBottom={false} controls={
        <SegmentedControl aria-label="Build activity view" size="xs" value={view} onChange={setView} data={[
          { value: 'map', label: <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><IconChartDots3 size={13} />Map</span> },
          { value: 'activity', label: <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><IconList size={13} />Activity</span> },
        ]} />
      }>
        {view === 'map' ? <BuildFileMap executions={toolExecutions} active={isGenerating} colors={colors} isDark={isDark} onOpenFile={onOpenFile} /> : hasNarration ? (
          <BuildNarratorChat
            messages={narratorMessages}
            colors={colors}
            isDark={isDark}
            showHeader={false}
            withBorder={false}
          />
        ) : (
          <>
            {latestNarration && <Text p="sm" size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{latestNarration}</Text>}
            {activity.length ? <div role="log" aria-label="Live build activity" style={{ padding: '8px 14px' }}>
              {activity.map((entry) => <Text key={entry.id} size="xs" py={4} c={entry.type === 'error' ? 'red' : colors.textSecondary} style={{ fontFamily: 'monospace', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{entry.text}</Text>)}
            </div> : !latestNarration && <EmptySectionBody colors={colors} detail={t("narrationEmpty")} />}
          </>
        )}
      </BuildPaneSection>

      <style>{`
        @keyframes fadeInLine { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes fadeInChunk { from { opacity: 0; filter: blur(2px); } to { opacity: 0.9; filter: blur(0); } }
        @keyframes cursorBlink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }
        @keyframes thoughtFadeRise {
          0%   { opacity: 0; transform: translateY(10px); }
          100% { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </Box>
  );
}

export function getVisibleBuildFileCount(
  buildLog: BuildLogEntry[],
  projectFileCount: number,
): number {
  const changedFileCount = new Set(
    buildLog.filter((entry) => entry.type === "file").map((entry) => entry.text),
  ).size;
  const visibleProjectFileCount = Number.isFinite(projectFileCount)
    ? Math.max(0, Math.floor(projectFileCount))
    : 0;
  return Math.max(changedFileCount, visibleProjectFileCount);
}


function BuildPaneSection({
  colors,
  title,
  children,
  bodyRef,
  borderBottom = true,
  rightLabel,
  controls,
}: {
  colors: ColorScheme;
  title: string;
  children: ReactNode;
  bodyRef?: RefObject<HTMLDivElement | null>;
  borderBottom?: boolean;
  rightLabel?: string;
  controls?: ReactNode;
}) {
  return (
    <Box
      style={{
        minHeight: 0,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        borderBottom: borderBottom ? `1px solid ${colors.border}` : "none",
      }}
    >
      <Box
        style={{
          minHeight: 38,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          padding: "0 14px",
          borderBottom: `1px solid ${colors.border}`,
          background: "rgba(255,255,255,0.015)",
        }}
      >
        <Text
          size="xs"
          fw={600}
          c={colors.textSecondary}
          tt="uppercase"
          style={{ letterSpacing: 0 }}
        >
          {title}
        </Text>
        {controls}
        {rightLabel && (
          <Text
            size="10px"
            c={colors.textMuted}
            style={{ opacity: 0.42, whiteSpace: "nowrap" }}
          >
            {rightLabel}
          </Text>
        )}
      </Box>
      <Box
        ref={bodyRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          scrollbarWidth: "thin",
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

function EmptySectionBody({
  colors,
  detail,
}: {
  colors: ColorScheme;
  detail: string;
}) {
  return (
    <Box style={{ padding: "14px 16px" }}>
      <Text size="xs" c={colors.textMuted} style={{ opacity: 0.55 }}>
        {detail}
      </Text>
    </Box>
  );
}
