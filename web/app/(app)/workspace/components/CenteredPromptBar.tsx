"use client";

import { authedBackendFetch } from '@/lib/backendAuth';
import { forwardRef, useRef, useCallback, useState } from "react";
import {
  IconSparkles,
  IconWand,
  IconArrowsMaximize,
  IconChevronDown,
  IconCpu,
  IconX,
  IconFileText,
} from "@tabler/icons-react";
import {
  Popover,
  Text,
  Badge,
  Tooltip,
  Loader,
  Modal,
  Button,
  Group as MGroup,
  Stack as MStack,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useTranslations } from "next-intl";
import { getBackendHttpBase } from "@/lib/backend";
import { resolveKeyAction } from "@/lib/chat/chatInputKeys";
import { PlanImportModal } from "@/components/workspace/PlanImportModal";
import {
  modelItemLabel,
  type GroupedModelData,
  type GroupedModelItem,
} from "../hooks/useModels";

interface ModelPricingInfo {
  provider: string;
  inputCostPerMtok: number;
  outputCostPerMtok: number;
  isCheap: boolean;
  isFree: boolean;
}

export type { GroupedModelItem, GroupedModelData };

interface CenteredPromptBarProps {
  value: string;
  onChange: (value: string) => void;
  onSend: (text?: string) => void;
  placeholder?: string;
  submitLabel?: string;
  disabled?: boolean;
  isDark?: boolean;
  /** Model picker props */
  selectedModel?: string;
  onModelChange?: (modelId: string) => void;
  groupedModelData?: GroupedModelData[];
  modelPricingMap?: Map<string, ModelPricingInfo>;
  modelLabelMap?: Map<string, string>;
  /** Imports a complete Markdown plan.md and starts the build without Q&A */
  onUsePlan?: (markdown: string) => void;
  /** Last sent message for ↑-arrow recall (Q-13 Phase 3) */
  lastSentMessage?: string | null;
  /** Cmd+K handler — opens command palette (Q-13 Phase 3) */
  onCommandPalette?: () => void;
}

/**
 * Claude-style prompt bar — full-width card with textarea on top and
 * an action row (model picker · spacer · enhance · create) below.
 * No jarring width animation on focus; just a clean border highlight.
 */
export const CenteredPromptBar = forwardRef<
  HTMLTextAreaElement,
  CenteredPromptBarProps
>(function CenteredPromptBar(
  {
    value,
    onChange,
    onSend,
    placeholder,
    submitLabel,
    disabled = false,
    isDark = true,
    selectedModel,
    onModelChange,
    groupedModelData,
    modelPricingMap,
    modelLabelMap,
    onUsePlan,
    lastSentMessage,
    onCommandPalette,
  },
  ref,
) {
  const t = useTranslations("workspace.promptBar");
  const isCompact = useMediaQuery("(max-width: 48em)");
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef =
    (ref as React.RefObject<HTMLTextAreaElement>) || internalRef;
  const [modelOpen, setModelOpen] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [enhanceError, setEnhanceError] = useState<string | null>(null);
  const [preEnhanceSnapshot, setPreEnhanceSnapshot] = useState<string | null>(
    null,
  );
  const [expandOpen, setExpandOpen] = useState(false);
  const [expandDraft, setExpandDraft] = useState("");
  const [planImportOpen, setPlanImportOpen] = useState(false);

  /** Shared enhance logic — calls the backend, returns the enhanced text or null on failure. */
  const callEnhance = useCallback(
    async (text: string): Promise<string | null> => {
      const trimmed = text.trim();
      if (!trimmed) return null;
      setEnhancing(true);
      setEnhanceError(null);
      try {
        const res = await authedBackendFetch(`${getBackendHttpBase()}/api/enhance-prompt`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: trimmed }),
        });
        if (res.status === 429) {
          setEnhanceError(t("errors.rateLimit"));
          return null;
        }
        if (!res.ok) {
          setEnhanceError(t("errors.enhancementUnavailable"));
          return null;
        }
        const data = await res.json();
        if (data.skipped) {
          setEnhanceError(t("errors.alreadyGood"));
          return null;
        }
        if (data.enhanced && data.enhanced !== trimmed) return data.enhanced;
        setEnhanceError(t("errors.alreadyGood"));
        return null;
      } catch {
        setEnhanceError(t("errors.enhancementUnavailable"));
        return null;
      } finally {
        setEnhancing(false);
      }
    },
    [t],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Q-13 Phase 3: Cmd+K and ↑ recall
      const action = resolveKeyAction(
        {
          key: e.key,
          metaKey: e.metaKey,
          ctrlKey: e.ctrlKey,
          shiftKey: e.shiftKey,
        },
        { value, paletteOpen: false, lastSentMessage: lastSentMessage ?? null },
      );
      if (action) {
        e.preventDefault();
        if (action.type === "recall") onChange(action.message);
        else if (action.type === "open-palette" && onCommandPalette)
          onCommandPalette();
        return;
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (value.trim() && !disabled) {
          onSend(value.trim());
        }
      }
    },
    [
      value,
      disabled,
      onSend,
      lastSentMessage,
      onCommandPalette,
      onChange,
    ],
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      onChange(e.target.value);
      if (enhanceError) setEnhanceError(null);
      // Auto-resize: shrink then grow
      const el = e.target;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    },
    [onChange, enhanceError],
  );

  const handleEnhance = useCallback(async () => {
    if (!value.trim() || enhancing) return;
    const snapshot = value;
    setPreEnhanceSnapshot(snapshot);
    const enhanced = await callEnhance(snapshot);
    // Only apply if the user hasn't edited the text while the request was in-flight
    if (enhanced && textareaRef.current) {
      const current = textareaRef.current.value;
      if (current === snapshot) onChange(enhanced);
    }
  }, [value, enhancing, onChange, callEnhance, textareaRef]);

  const handleCreate = useCallback(() => {
    if (value.trim() && !disabled) {
      onSend(value.trim());
    }
  }, [value, disabled, onSend]);

  const barClassName = `easy-prompt-bar${isDark ? "" : " easy-prompt-bar--light"}`;
  const currentLabel = selectedModel && modelLabelMap?.get(selectedModel);
  const resolvedPlaceholder = placeholder ?? t("placeholder");

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        alignItems: "center",
      }}
    >
      <div className={barClassName}>
        {/* ── Textarea — full width, grows with content ── */}
        <div style={{ position: "relative", width: "100%" }}>
          <textarea
            ref={textareaRef}
            value={value}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            placeholder={resolvedPlaceholder}
            disabled={disabled}
            autoFocus
            // Password managers (LastPass/1Password/Bitwarden) heuristically tag
            // this composer as a login field and overlay their fill icon right
            // next to the model picker — it reads as a stray "password field".
            // Opt every known manager out.
            autoComplete="off"
            data-lpignore="true"
            data-1p-ignore="true"
            data-form-type="other"
            data-bwignore="true"
            rows={2}
            style={value.trim() ? { paddingRight: 32 } : undefined}
          />
          {value.trim() && (
            <button
              type="button"
              onClick={() => {
                onChange("");
                const el = textareaRef.current;
                if (el) {
                  el.style.height = "auto";
                  el.focus();
                }
              }}
              aria-label={t("clearInput")}
              style={{
                position: "absolute",
                top: 4,
                right: 4,
                width: 22,
                height: 22,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                border: "none",
                borderRadius: 6,
                background: isDark
                  ? "rgba(255,255,255,0.08)"
                  : "rgba(0,0,0,0.06)",
                color: isDark ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.4)",
                cursor: "pointer",
                padding: 0,
                transition: "background 0.12s ease, color 0.12s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = isDark
                  ? "rgba(255,255,255,0.15)"
                  : "rgba(0,0,0,0.1)";
                e.currentTarget.style.color = isDark
                  ? "rgba(255,255,255,0.7)"
                  : "rgba(0,0,0,0.6)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = isDark
                  ? "rgba(255,255,255,0.08)"
                  : "rgba(0,0,0,0.06)";
                e.currentTarget.style.color = isDark
                  ? "rgba(255,255,255,0.45)"
                  : "rgba(0,0,0,0.4)";
              }}
            >
              <IconX size={13} stroke={2} />
            </button>
          )}
        </div>

        {/* ── Action row ── */}
        <div className="easy-prompt-actions">
          {/* Model picker — left side */}
          {groupedModelData && groupedModelData.length > 0 && (
            isCompact ? (
              <label
                className="easy-model-trigger"
                style={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  height: 30,
                  padding: "0 8px",
                  borderRadius: 8,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <IconCpu size={15} stroke={1.8} aria-hidden="true" />
                <span className="easy-model-label">
                  {currentLabel || t("selectModel")}
                </span>
                <IconChevronDown size={12} stroke={2} aria-hidden="true" />
                <select
                  aria-label={t("selectAiModel")}
                  value={selectedModel || ""}
                  onChange={(event) => onModelChange?.(event.currentTarget.value)}
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    opacity: 0,
                    cursor: "pointer",
                  }}
                >
                  {groupedModelData.flatMap((group) => group.items).map((item) => (
                    <option key={item.value} value={item.value} disabled={item.disabled}>
                      {modelItemLabel(item)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
            <Popover
              opened={modelOpen}
              onChange={setModelOpen}
              position="top-start"
              offset={8}
              width={280}
              shadow="xl"
              radius="md"
              styles={{
                dropdown: {
                  backgroundColor: isDark
                    ? "rgba(15, 17, 26, 0.97)"
                    : "rgba(255,255,255,0.98)",
                  backdropFilter: "blur(20px)",
                  border: isDark
                    ? "1px solid rgba(255,255,255,0.1)"
                    : "1px solid rgba(0,0,0,0.1)",
                  padding: 0,
                  maxHeight: 360,
                  overflowY: "auto",
                },
              }}
            >
              <Popover.Target>
                <button
                  type="button"
                  className="easy-model-trigger"
                  onClick={() => setModelOpen((open) => !open)}
                  aria-label={t("selectAiModel")}
                  aria-haspopup="dialog"
                  aria-expanded={modelOpen}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "flex-start",
                    height: 30,
                    borderRadius: 8,
                    border: "none",
                    background: modelOpen
                      ? isDark
                        ? "rgba(255,255,255,0.1)"
                        : "rgba(0,0,0,0.08)"
                      : "transparent",
                    cursor: "pointer",
                    flexShrink: 0,
                    transition: "background 0.15s ease",
                    padding: "0 8px",
                  }}
                >
                    <svg
                      width="16"
                      height="16"
                      viewBox="7 6 6 7"
                      shapeRendering="crispEdges"
                    >
                      <rect
                        width="1"
                        height="1"
                        x="9"
                        y="7"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                      <rect
                        width="1"
                        height="1"
                        x="10"
                        y="7"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                      <rect
                        width="1"
                        height="1"
                        x="11"
                        y="7"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                      <rect
                        width="1"
                        height="1"
                        x="8"
                        y="8"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                      <rect
                        width="1"
                        height="1"
                        x="8"
                        y="9"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                      <rect
                        width="1"
                        height="1"
                        x="8"
                        y="10"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                      <rect
                        width="1"
                        height="1"
                        x="9"
                        y="11"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                      <rect
                        width="1"
                        height="1"
                        x="10"
                        y="11"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                      <rect
                        width="1"
                        height="1"
                        x="11"
                        y="11"
                        fill={
                          isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.5)"
                        }
                      />
                    </svg>
                    <span className="easy-model-label">
                      {currentLabel || t("selectModel")}
                    </span>
                </button>
              </Popover.Target>

              <Popover.Dropdown>
                <div style={{ padding: "8px 0" }}>
                  {groupedModelData.map((group) => (
                    <div key={group.group}>
                      {group.items.map((item) => {
                        const isActive = item.value === selectedModel;
                        const pricing = modelPricingMap?.get(item.value);
                        let tier:
                          | "free"
                          | "cheap"
                          | "medium"
                          | "expensive"
                          | "unknown" = "unknown";
                        if (pricing) {
                          if (pricing.isFree) tier = "free";
                          else if (pricing.isCheap) tier = "cheap";
                          else if (pricing.outputCostPerMtok >= 10)
                            tier = "expensive";
                          else tier = "medium";
                        }
                        const multiplier =
                          tier === "free"
                            ? t("free")
                            : tier === "expensive"
                              ? "3x"
                              : tier === "medium"
                                ? "2x"
                                : tier === "cheap"
                                  ? "1x"
                                  : "\u2014";
                        const tierColor =
                          tier === "free"
                            ? "gray"
                            : tier === "expensive"
                              ? "red"
                              : tier === "medium"
                                ? "yellow"
                                : tier === "cheap"
                                  ? "teal"
                                  : "gray";
                        return (
                          <button
                            key={item.value}
                            type="button"
                            disabled={item.disabled}
                            title={item.disabled ? modelItemLabel(item) : undefined}
                            onClick={() => {
                              if (item.disabled) return;
                              onModelChange?.(item.value);
                              setModelOpen(false);
                            }}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              width: "100%",
                              padding: "7px 12px",
                              border: "none",
                              background: isActive
                                ? isDark
                                  ? "rgba(59,130,246,0.12)"
                                  : "rgba(59,130,246,0.08)"
                                : "transparent",
                              cursor: item.disabled ? "not-allowed" : "pointer",
                              opacity: item.disabled ? 0.5 : 1,
                              transition: "background 0.1s ease",
                              gap: 8,
                            }}
                            onMouseEnter={(e) => {
                              if (!isActive && !item.disabled)
                                e.currentTarget.style.background = isDark
                                  ? "rgba(255,255,255,0.05)"
                                  : "rgba(0,0,0,0.04)";
                            }}
                            onMouseLeave={(e) => {
                              if (!isActive)
                                e.currentTarget.style.background =
                                  "transparent";
                            }}
                          >
                            <Text
                              size="xs"
                              fw={isActive ? 600 : 400}
                              style={{
                                color: isActive
                                  ? isDark
                                    ? "#93bbfc"
                                    : "#3b82f6"
                                  : isDark
                                    ? "rgba(255,255,255,0.75)"
                                    : "rgba(0,0,0,0.75)",
                                flex: 1,
                                textAlign: "left",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {modelItemLabel(item)}
                            </Text>
                            <Badge
                              size="xs"
                              variant="light"
                              color={tierColor}
                              styles={{
                                root: {
                                  paddingLeft: 5,
                                  paddingRight: 5,
                                  fontWeight: 600,
                                  flexShrink: 0,
                                },
                              }}
                            >
                              {multiplier}
                            </Badge>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </Popover.Dropdown>
            </Popover>
            )
          )}

          <div className="easy-prompt-actions-spacer" />

          {onUsePlan && (
            <Tooltip
              label={t("usePlan")}
              position="top"
              withArrow
              openDelay={300}
              disabled={isCompact}
            >
              <button
                type="button"
                className="easy-enhance-btn"
                onClick={() => setPlanImportOpen(true)}
                disabled={disabled}
                aria-label={t("usePlan")}
              >
                <IconFileText size={15} />
              </button>
            </Tooltip>
          )}

          {/* Enhance — shown when there's enough text */}
          {value.trim().length > 5 && (
            <Tooltip
              label={t("enhancePrompt")}
              position="top"
              withArrow
              openDelay={300}
              disabled={isCompact}
            >
              <button
                type="button"
                className="easy-enhance-btn"
                onClick={handleEnhance}
                disabled={enhancing || disabled}
                aria-label={t("enhancePrompt")}
              >
                {enhancing ? (
                  <Loader size={14} color="rgba(255,255,255,0.7)" />
                ) : (
                  <IconWand size={16} />
                )}
              </button>
            </Tooltip>
          )}

          {/* Expand — shown when prompt is long */}
          {value.trim().length > 100 && (
            <Tooltip
              label={t("expandEditor")}
              position="top"
              withArrow
              openDelay={300}
              disabled={isCompact}
            >
              <button
                type="button"
                className="easy-enhance-btn"
                onClick={() => {
                  setExpandDraft(value);
                  setExpandOpen(true);
                }}
                disabled={disabled}
                aria-label={t("expandPromptEditor")}
              >
                <IconArrowsMaximize size={15} />
              </button>
            </Tooltip>
          )}

          {/* Create */}
          <button
            type="button"
            className="easy-create-btn"
            onClick={handleCreate}
            disabled={disabled || !value.trim()}
            aria-label={submitLabel ?? t("create")}
          >
            <IconSparkles size={16} />
            <span className="easy-create-label">{submitLabel ?? t("create")}</span>
          </button>
        </div>
      </div>

      {enhanceError && (
        <Text
          size="xs"
          role="status"
          aria-live="polite"
          style={{
            width: "min(680px, calc(100vw - 24px))",
            color: isDark ? "rgba(255,255,255,0.72)" : "rgba(0,0,0,0.68)",
            textAlign: "left",
          }}
        >
          {enhanceError}
        </Text>
      )}

      {/* ── Expanded editor modal ── */}
      <Modal
        opened={expandOpen}
        onClose={() => setExpandOpen(false)}
        title={t("editPrompt")}
        size="xl"
        centered
        styles={{
          header: {
            borderBottom: `1px solid ${isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.08)"}`,
            backgroundColor: isDark ? "#0c0816" : "#fff",
          },
          body: { backgroundColor: isDark ? "#0c0816" : "#fff" },
          content: {
            backgroundColor: isDark ? "#0c0816" : "#fff",
            border: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.1)"}`,
          },
        }}
      >
        <MStack gap="md">
          <textarea
            value={expandDraft}
            onChange={(e) => setExpandDraft(e.target.value)}
            autoFocus
            autoComplete="off"
            data-lpignore="true"
            data-1p-ignore="true"
            data-form-type="other"
            data-bwignore="true"
            style={{
              width: "100%",
              minHeight: 280,
              maxHeight: 500,
              resize: "vertical",
              background: isDark ? "rgba(255,255,255,0.03)" : "#eef0f4",
              border: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.1)"}`,
              borderRadius: 10,
              padding: "12px 14px",
              color: isDark ? "rgba(255,255,255,0.9)" : "#171717",
              fontSize: 14,
              lineHeight: 1.6,
              fontFamily: "inherit",
              outline: "none",
            }}
            onFocus={(e) => {
              e.target.style.borderColor = "rgba(59,130,246,0.3)";
            }}
            onBlur={(e) => {
              e.target.style.borderColor = isDark
                ? "rgba(255,255,255,0.08)"
                : "rgba(0,0,0,0.1)";
            }}
          />
          <MGroup gap="xs">
            <Button
              variant="subtle"
              color="violet"
              size="sm"
              leftSection={
                enhancing ? <Loader size={14} /> : <IconWand size={15} />
              }
              loading={enhancing}
              onClick={async () => {
                if (!expandDraft.trim() || enhancing) return;
                setPreEnhanceSnapshot(expandDraft);
                const enhanced = await callEnhance(expandDraft);
                if (enhanced) setExpandDraft(enhanced);
              }}
            >
              {t("enhanceWithAi")}
            </Button>
            <Text size="xs" c="dimmed">
              {t("charCount", { count: expandDraft.length })}
            </Text>
            {enhanceError && (
              <Text size="xs" c="red.5">
                {enhanceError}
              </Text>
            )}
            {preEnhanceSnapshot && !enhancing && (
              <Button
                variant="subtle"
                color="gray"
                size="xs"
                onClick={() => {
                  setExpandDraft(preEnhanceSnapshot);
                  setPreEnhanceSnapshot(null);
                  setEnhanceError(null);
                }}
              >
                {t("undo")}
              </Button>
            )}
          </MGroup>
          <Button
            size="sm"
            variant="gradient"
            gradient={{ from: "blue", to: "violet" }}
            leftSection={<IconSparkles size={15} />}
            disabled={!expandDraft.trim() || enhancing}
            fullWidth
            onClick={() => {
              onChange(expandDraft);
              setExpandOpen(false);
              if (expandDraft.trim() && !disabled) {
                onSend(expandDraft.trim());
              }
            }}
          >
            {t("create")}
          </Button>
        </MStack>
      </Modal>
      {onUsePlan && (
        <PlanImportModal
          opened={planImportOpen}
          onClose={() => setPlanImportOpen(false)}
          onSubmit={onUsePlan}
          disabled={disabled}
          isDark={isDark}
        />
      )}
    </div>
  );
});
