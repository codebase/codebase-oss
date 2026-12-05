"use client";

import { useState, useEffect, useRef } from "react";
import {
  Tabs,
  Stack,
  Text,
  Group,
  Box,
  ScrollArea,
  Loader,
} from "@mantine/core";
import { IconTerminal, IconAlertTriangle } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { BuildLogEntry, ColorScheme } from "../types";
import { LogEntry } from "./LogEntry";

export interface LogsTabPanelProps {
  buildLog: BuildLogEntry[];
  isGenerating: boolean;
  colors: ColorScheme;
  currentProgressStep?: string;
  onSendToChat?: (text: string) => void;
}

/** Format elapsed time as human-readable "Xm Ys" or "Xs" */
function formatElapsed(startMs: number): string {
  const elapsed = Math.floor((Date.now() - startMs) / 1000);
  if (elapsed < 60) return `${elapsed}s`;
  const m = Math.floor(elapsed / 60);
  const s = elapsed % 60;
  return `${m}m ${s}s`;
}

export function LogsTabPanel({
  buildLog,
  isGenerating,
  colors,
  currentProgressStep,
  onSendToChat,
}: LogsTabPanelProps) {
  const t = useTranslations("workspace.logsPanel");
  // Track elapsed time since generation started
  const generatingStartRef = useRef<number | null>(null);
  const [elapsedDisplay, setElapsedDisplay] = useState("");
  const lastLogTimeRef = useRef<number>(Date.now());
  const [isStale, setIsStale] = useState(false);

  // When isGenerating transitions to true, record start time
  useEffect(() => {
    if (isGenerating) {
      if (!generatingStartRef.current) {
        generatingStartRef.current = Date.now();
      }
      lastLogTimeRef.current = Date.now();
      setIsStale(false);
    } else {
      generatingStartRef.current = null;
      setElapsedDisplay("");
      setIsStale(false);
    }
  }, [isGenerating]);

  // Tick elapsed timer + stale detection every second while generating
  useEffect(() => {
    if (!isGenerating) return;
    const interval = setInterval(() => {
      if (generatingStartRef.current) {
        setElapsedDisplay(formatElapsed(generatingStartRef.current));
      }
      // Stale if no log entry for >20 seconds
      const gap = Date.now() - lastLogTimeRef.current;
      setIsStale(gap > 20000);
    }, 1000);
    return () => clearInterval(interval);
  }, [isGenerating]);

  // Track when last log entry arrives
  useEffect(() => {
    if (buildLog.length > 0) {
      lastLogTimeRef.current = Date.now();
      setIsStale(false);
    }
  }, [buildLog.length]);

  // Auto-scroll to top when new logs arrive (list is rendered in reverse — newest first)
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [buildLog.length]);

  return (
    <Tabs.Panel
      value="logs"
      style={{
        flex: 1,
        overflow: "hidden",
        minHeight: 0,
        position: "relative",
      }}
    >
      {/* Status header bar when generating */}
      {isGenerating && (
        <Box
          px="sm"
          py={6}
          style={{
            borderBottom: `1px solid ${colors.border}`,
            backgroundColor: colors.cardBg,
            flexShrink: 0,
          }}
        >
          <Group gap={8} justify="space-between" align="center" wrap="nowrap">
            <Group
              gap={8}
              align="center"
              wrap="nowrap"
              style={{ flex: 1, minWidth: 0 }}
            >
              {/* Pulsing green dot */}
              <Box
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  backgroundColor: isStale ? "#f59e0b" : "#22c55e",
                  flexShrink: 0,
                  animation: "logPulse 1.5s ease-in-out infinite",
                }}
              />
              <Text
                size="xs"
                c={colors.textSecondary}
                style={{
                  fontFamily: "monospace",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  flex: 1,
                }}
              >
                {currentProgressStep || t("building")}
              </Text>
            </Group>
            <Group
              gap={8}
              align="center"
              wrap="nowrap"
              style={{ flexShrink: 0 }}
            >
              {isStale && (
                <Group gap={4} align="center" wrap="nowrap">
                  <IconAlertTriangle size={12} color="#f59e0b" />
                  <Text
                    size="xs"
                    c="#f59e0b"
                    style={{ fontFamily: "monospace", fontSize: 10 }}
                  >
                    {t("waitingActivity")}
                  </Text>
                </Group>
              )}
              {elapsedDisplay && (
                <Text
                  size="xs"
                  c={colors.textMuted}
                  style={{
                    fontFamily: "monospace",
                    fontSize: 11,
                    flexShrink: 0,
                  }}
                >
                  {elapsedDisplay}
                </Text>
              )}
              <Text
                size="xs"
                c={colors.textMuted}
                style={{ fontFamily: "monospace", fontSize: 10, flexShrink: 0 }}
              >
                {t("eventCount", { count: buildLog.length })}
              </Text>
            </Group>
          </Group>
        </Box>
      )}

      <ScrollArea
        style={{
          position: "absolute",
          top: isGenerating ? 38 : 0,
          left: 0,
          right: 0,
          bottom: 0,
        }}
        px="sm"
        py="xs"
        scrollbarSize={6}
        viewportRef={scrollRef}
      >
        {/* Build log timeline */}
        {buildLog.length > 0 ? (
          <Stack gap={1}>
            {[...buildLog].reverse().map((entry) => {
              const icon =
                entry.type === "phase"
                  ? "\u25BA"
                  : entry.type === "tool"
                    ? entry.status === "done"
                      ? "\u2713"
                      : "\u2699"
                    : entry.type === "file"
                      ? "+"
                      : entry.type === "task"
                        ? entry.status === "done"
                          ? "\u2713"
                          : "\u25CB"
                        : entry.type === "error"
                          ? "\u2717"
                          : entry.type === "tokens"
                            ? "$"
                            : "\u00B7";
              const iconColor =
                entry.type === "error"
                  ? "#ef4444"
                  : entry.type === "phase"
                    ? colors.accent
                    : entry.status === "done"
                      ? "#22c55e"
                      : colors.textMuted;
              const fullText =
                entry.text + (entry.detail ? `\n${entry.detail}` : "");
              const isLong = fullText.length > 120 || fullText.includes("\n");
              return (
                <LogEntry
                  key={entry.id}
                  icon={icon}
                  iconColor={iconColor}
                  time={entry.time}
                  text={`${entry.text}${entry.repeatCount && entry.repeatCount > 1 ? ` (${entry.repeatCount}x)` : ""}`}
                  detail={entry.detail}
                  isError={entry.type === "error"}
                  isLong={isLong}
                  colors={colors}
                  onSendToChat={onSendToChat}
                />
              );
            })}
          </Stack>
        ) : isGenerating ? (
          <Stack align="center" gap="sm" py="xl">
            <Loader size={20} color={colors.accent} />
            <Text size="xs" c={colors.textSecondary}>
              {t("waitingEvents")}
            </Text>
            <Text
              size="xs"
              c={colors.textSecondary}
              style={{ fontFamily: "monospace", fontSize: 10 }}
            >
              {t("eventsStream")}
            </Text>
          </Stack>
        ) : (
          <Stack align="center" gap="xs" py="xl">
            <IconTerminal
              size={24}
              color={colors.textMuted}
              style={{ opacity: 0.5 }}
            />
            <Text size="xs" c={colors.textSecondary}>
              {t("buildLogsAppear")}
            </Text>
          </Stack>
        )}
      </ScrollArea>

      {/* Pulse animation */}
      <style>{`
        @keyframes logPulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
      `}</style>
    </Tabs.Panel>
  );
}
