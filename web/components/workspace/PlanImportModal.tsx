"use client";

import { useCallback, useRef, useState, type ChangeEvent } from "react";
import { Button, Group, Modal, Stack, Text, Textarea } from "@mantine/core";
import { IconFileText, IconRocket, IconUpload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

interface PlanImportModalProps {
  opened: boolean;
  onClose: () => void;
  onSubmit: (markdown: string) => void;
  disabled?: boolean;
  isDark?: boolean;
}

export function PlanImportModal({
  opened,
  onClose,
  onSubmit,
  disabled = false,
  isDark = true,
}: PlanImportModalProps) {
  const t = useTranslations("workspace.planImport");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [fileName, setFileName] = useState("");

  const handleFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (!file) return;

      const text = await file.text();
      setDraft(text);
      setFileName(file.name);
    },
    [],
  );

  const handleSubmit = useCallback(() => {
    const markdown = draft.trim();
    if (!markdown || disabled) return;
    onSubmit(markdown);
    setDraft("");
    setFileName("");
    onClose();
  }, [draft, disabled, onSubmit, onClose]);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("title")}
      size="xl"
      centered
      styles={{
        header: {
          borderBottom: `1px solid ${isDark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.08)"}`,
          backgroundColor: isDark ? "#0c0d14" : "#fff",
        },
        body: { backgroundColor: isDark ? "#0c0d14" : "#fff" },
        content: {
          backgroundColor: isDark ? "#0c0d14" : "#fff",
          border: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.1)"}`,
        },
      }}
    >
      <Stack gap="md">
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,text/markdown,text/plain"
          style={{ display: "none" }}
          onChange={handleFileChange}
        />

        <Group gap="xs" justify="space-between">
          <Group gap="xs">
            <Button
              size="xs"
              variant="light"
              leftSection={<IconUpload size={14} />}
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
            >
              {t("upload")}
            </Button>
            {fileName && (
              <Text
                size="xs"
                c="dimmed"
                style={{ display: "flex", alignItems: "center", gap: 6 }}
              >
                <IconFileText size={13} />
                {fileName}
              </Text>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            {t("charCount", { count: draft.trim().length })}
          </Text>
        </Group>

        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          placeholder={t("placeholder")}
          aria-label={t("textareaAria")}
          autosize
          minRows={14}
          maxRows={22}
          disabled={disabled}
          styles={{
            input: {
              backgroundColor: isDark ? "rgba(255,255,255,0.035)" : "#f4f6f8",
              borderColor: isDark
                ? "rgba(255,255,255,0.09)"
                : "rgba(0,0,0,0.11)",
              color: isDark ? "rgba(255,255,255,0.9)" : "#171717",
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
              fontSize: 13,
              lineHeight: 1.55,
            },
          }}
        />

        <Group justify="flex-end" gap="xs">
          <Button
            variant="subtle"
            color="gray"
            onClick={onClose}
            disabled={disabled}
          >
            {t("cancel")}
          </Button>
          <Button
            leftSection={<IconRocket size={14} />}
            disabled={!draft.trim() || disabled}
            onClick={handleSubmit}
          >
            {t("startBuild")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
