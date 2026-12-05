"use client";

import { useState } from "react";
import { Paper, Stack, Group, Text, Button, Badge, UnstyledButton } from "@mantine/core";
import { IconSparkles, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import type { QualityNotes } from "../types";

/**
 * Advisory findings from a build that PASSED (launch T1.3).
 *
 * Discipline, in order: lead with success; at most three primary notes in
 * product language; the user decides whether to spend a follow-up on them.
 * Nothing here runs on its own, and gate codes never reach the screen — they
 * ride on the note for telemetry only.
 */
export function QualityNotesCard({
  notes,
  isDark,
  isGenerating,
  onFix,
  onDismiss,
}: {
  notes: QualityNotes;
  isDark: boolean;
  isGenerating: boolean;
  /** Send a follow-up addressing the given notes (all when omitted). */
  onFix: (noteIds: string[]) => void;
  onDismiss: () => void;
}) {
  const [showMore, setShowMore] = useState(false);
  const primary = notes.primary.slice(0, 3);
  const more = [...notes.primary.slice(3), ...notes.more];
  const allIds = [...primary, ...more].map((note) => note.id);
  if (allIds.length === 0) return null;

  return (
    <Paper
      p="md"
      radius="lg"
      role="region"
      aria-label={notes.headline}
      data-testid="quality-notes-card"
      style={{
        maxWidth: "95%",
        background: isDark
          ? "linear-gradient(135deg, rgba(139, 92, 246, 0.10), rgba(56, 189, 248, 0.06))"
          : "linear-gradient(135deg, rgba(139, 92, 246, 0.07), rgba(56, 189, 248, 0.04))",
        border: isDark ? "1px solid rgba(139, 92, 246, 0.25)" : "1px solid rgba(139, 92, 246, 0.2)",
      }}
    >
      <Stack gap="sm">
        <Group gap="xs" wrap="nowrap">
          <IconSparkles size={16} color="var(--mantine-color-violet-5)" />
          <Text fw={700} size="sm">
            {notes.headline}
          </Text>
          <Badge size="xs" variant="light" color="violet" ml="auto">
            {allIds.length === 1 ? "1 suggestion" : `${allIds.length} suggestions`}
          </Badge>
        </Group>
        <Text size="xs" c="dimmed">
          A few optional polish items came up while checking your app. Fix them with a follow-up, or dismiss them.
        </Text>

        <Stack gap={6} component="ul" style={{ margin: 0, paddingLeft: 18 }}>
          {primary.map((note) => (
            <Text component="li" size="sm" key={note.id}>
              {note.title}
            </Text>
          ))}
          {showMore &&
            more.map((note) => (
              <Text component="li" size="sm" key={note.id} c="dimmed">
                {note.title}
              </Text>
            ))}
        </Stack>

        {more.length > 0 && (
          <UnstyledButton
            onClick={() => setShowMore((v) => !v)}
            aria-expanded={showMore}
            style={{ display: "inline-flex", alignItems: "center", gap: 4, alignSelf: "flex-start" }}
          >
            <Text size="xs" c="dimmed" fw={600}>
              {showMore ? "Show fewer" : `${more.length} more`}
            </Text>
            {showMore ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />}
          </UnstyledButton>
        )}

        <Group gap="xs" justify="flex-end">
          <Button size="xs" variant="subtle" color="gray" onClick={onDismiss} disabled={isGenerating}>
            Dismiss
          </Button>
          <Button
            size="xs"
            variant="light"
            color="violet"
            leftSection={<IconSparkles size={14} />}
            onClick={() => onFix(allIds)}
            disabled={isGenerating}
          >
            Fix with AI
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
