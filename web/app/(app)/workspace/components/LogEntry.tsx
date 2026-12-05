"use client";

import { useState } from "react";
import {
  Box,
  Group,
  Text,
  CopyButton,
  ActionIcon,
  Tooltip,
} from "@mantine/core";
import { IconCopy, IconCheck } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { ColorScheme } from "../types";

/** Truncatable log entry -- collapses long text to one line, click to expand */
export function LogEntry({
  icon,
  iconColor,
  time,
  text,
  detail,
  isError,
  isLong,
  colors: c,
  onSendToChat,
}: {
  icon: string;
  iconColor: string;
  time: string;
  text: string;
  detail?: string;
  isError: boolean;
  isLong: boolean;
  colors: ColorScheme;
  onSendToChat?: (text: string) => void;
}) {
  const t = useTranslations("workspace.logsPanel");
  const [expanded, setExpanded] = useState(false);
  const truncated = isLong && !expanded;
  const displayText = truncated
    ? (text.split("\n")[0] ?? "").slice(0, 100)
    : text;
  const fullText = detail ? `${text}\n${detail}` : text;

  return (
    <Group
      gap={6}
      wrap="nowrap"
      py={2}
      align="flex-start"
      className="log-entry"
      style={{ ...(isLong ? { cursor: "pointer" } : {}), position: "relative" }}
      onClick={isLong ? () => setExpanded((e) => !e) : undefined}
    >
      <Text
        size="xs"
        c={c.textMuted}
        style={{ fontFamily: "monospace", flexShrink: 0, width: 52 }}
      >
        {time}
      </Text>
      <Text
        size="xs"
        c={iconColor}
        style={{
          fontFamily: "monospace",
          flexShrink: 0,
          width: 12,
          textAlign: "center",
        }}
      >
        {icon}
      </Text>
      <Box style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
        <Text
          size="xs"
          c={isError ? "#ef4444" : c.text}
          style={{
            fontFamily: "monospace",
            wordBreak: "break-word",
            overflowWrap: "anywhere",
            ...(truncated
              ? {
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }
              : {}),
          }}
        >
          {displayText}
          {truncated && "\u2026"}
        </Text>
        {!truncated && detail && (
          <Text
            size="xs"
            c={c.textMuted}
            style={{
              fontFamily: "monospace",
              wordBreak: "break-word",
              whiteSpace: "pre-wrap",
            }}
          >
            {detail}
          </Text>
        )}
      </Box>
      <Group
        gap={2}
        style={{ flexShrink: 0, opacity: 0, transition: "opacity 0.15s" }}
        className="log-copy-btn"
      >
        <CopyButton value={fullText} timeout={2000}>
          {({ copied, copy }) => (
            <Tooltip label={copied ? t("copied") : t("copy")} withArrow fz="xs">
              <ActionIcon
                variant="subtle"
                color={copied ? "teal" : "gray"}
                size={16}
                onClick={(e: React.MouseEvent) => {
                  e.stopPropagation();
                  copy();
                }}
              >
                {copied ? <IconCheck size={10} /> : <IconCopy size={10} />}
              </ActionIcon>
            </Tooltip>
          )}
        </CopyButton>
        {isError && onSendToChat && (
          <Tooltip label={t("sendToChat")} withArrow fz="xs">
            <ActionIcon
              variant="subtle"
              color="blue"
              size={16}
              onClick={(e: React.MouseEvent) => {
                e.stopPropagation();
                onSendToChat(fullText);
              }}
            >
              <Text size="8px" fw={700}>
                {">"}
              </Text>
            </ActionIcon>
          </Tooltip>
        )}
      </Group>
      {isLong && (
        <Text
          size="xs"
          c={c.textMuted}
          style={{ flexShrink: 0, fontSize: 9, opacity: 0.6 }}
        >
          {expanded ? "\u25B2" : "\u25BC"}
        </Text>
      )}
    </Group>
  );
}
