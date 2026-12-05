"use client";

import { authedBackendFetch } from '@/lib/backendAuth';
import { useMemo, useCallback, useState, useRef, useEffect } from "react";
import {
  Box,
  Tabs,
  Stack,
  Text,
  Group,
  Badge,
  Tree,
  useTree,
  getTreeExpandedState,
  ScrollArea,
  ActionIcon,
  Tooltip,
  TextInput,
} from "@mantine/core";
import {
  IconFolder,
  IconFileText,
  IconChevronRight,
  IconFilePlus,
  IconFolderPlus,
  IconTrash,
  IconPencil,
  IconCheck,
  IconX,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { FileInfo, ColorScheme } from "../types";
import { buildFileTree, getFileIcon, getBackendHttpBase } from "../utils";
import { FileEditorPanel } from "./FileEditorPanel";

export interface FilesTabPanelProps {
  files: FileInfo[];
  selectedFile: FileInfo | null;
  hoveredFilePath: string | null;
  isDark: boolean;
  colors: ColorScheme;
  projectId: string | null;
  modifiedFiles: Map<string, string>;
  onModifiedFilesChange: (files: Map<string, string>) => void;
  onFileSelect: (file: FileInfo) => void;
  onFileClose: () => void;
  onHoverFile: (path: string | null) => void;
  onSuggest: (file: FileInfo, content: string) => void;
  onFileContentUpdate: (filePath: string, content: string) => void;
  onFilesChanged: () => void; // Callback to refresh file list after create/delete/rename
}

// Inline creation input state
type CreatingState = { type: "file" | "folder"; parentPath: string } | null;
// Inline rename state
type RenamingState = { path: string; name: string } | null;

export function FilesTabPanel({
  files,
  selectedFile,
  hoveredFilePath,
  isDark,
  colors,
  projectId,
  modifiedFiles,
  onModifiedFilesChange,
  onFileSelect,
  onFileClose,
  onHoverFile,
  onSuggest,
  onFileContentUpdate,
  onFilesChanged,
}: FilesTabPanelProps) {
  const t = useTranslations("workspace.filesPanel");
  const [creating, setCreating] = useState<CreatingState>(null);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<RenamingState>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    path: string;
    isDir: boolean;
  } | null>(null);
  const newNameInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const codeFiles = useMemo(
    () => files.filter((f) => !f.path.includes(".phrase/")),
    [files],
  );
  const specFiles = useMemo(
    () => files.filter((f) => f.path.includes(".phrase/")),
    [files],
  );
  const codeTreeResult = useMemo(() => buildFileTree(codeFiles), [codeFiles]);
  const specTreeResult = useMemo(() => buildFileTree(specFiles), [specFiles]);
  const codeTree = useTree({
    initialExpandedState:
      codeTreeResult.tree.length > 0
        ? getTreeExpandedState(codeTreeResult.tree, "*")
        : {},
  });
  const specTree = useTree({
    initialExpandedState:
      specTreeResult.tree.length > 0
        ? getTreeExpandedState(specTreeResult.tree, "*")
        : {},
  });

  // Focus the inline input when creating/renaming
  useEffect(() => {
    if (creating && newNameInputRef.current) {
      setTimeout(() => newNameInputRef.current?.focus(), 50);
    }
  }, [creating]);
  useEffect(() => {
    if (renaming && renameInputRef.current) {
      setTimeout(() => renameInputRef.current?.focus(), 50);
    }
  }, [renaming]);

  // Close context menu on click outside
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [contextMenu]);

  const handleFileClick = useCallback(
    (file: FileInfo) => {
      if (file.type === "folder") return;
      onFileSelect(file);
    },
    [onFileSelect],
  );

  // ─── File operations ─────────────────────────────────────────
  const handleCreateSubmit = useCallback(async () => {
    if (!creating || !newName.trim() || !projectId) return;
    const fullPath = creating.parentPath
      ? `${creating.parentPath}/${newName.trim()}`
      : newName.trim();
    const base = getBackendHttpBase();
    const endpoint =
      creating.type === "file" ? "create-file" : "create-directory";

    try {
      const resp = await authedBackendFetch(
        `${base}/project/${encodeURIComponent(projectId)}/${endpoint}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: fullPath }),
        },
      );
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({ error: "Failed" }));
        console.error("Create failed:", data.error);
        return;
      }

      const creatingType = creating.type;
      setCreating(null);
      setNewName("");

      // Auto-select the new file and open in edit mode so user can add content
      if (creatingType === "file") {
        const newFile: FileInfo = {
          name: newName.trim(),
          path: fullPath,
          type: "file",
          content: "",
        };
        onFileSelect(newFile);
      }

      // Refresh file list from disk to persist the new entry
      onFilesChanged();
    } catch (err) {
      console.error("Create error:", err);
    }
  }, [creating, newName, projectId, onFilesChanged, onFileSelect]);

  const handleDeleteFile = useCallback(
    async (filePath: string) => {
      if (!projectId) return;
      if (
        !confirm(
          t("confirmDelete", { name: filePath.split("/").pop() || filePath }),
        )
      )
        return;

      const base = getBackendHttpBase();
      try {
        const resp = await authedBackendFetch(
          `${base}/project/${encodeURIComponent(projectId)}/delete-file?path=${encodeURIComponent(filePath)}`,
          { method: "DELETE" },
        );
        if (!resp.ok) {
          const data = await resp.json().catch(() => ({ error: "Failed" }));
          console.error("Delete failed:", data.error);
          return;
        }
        // If deleted file was selected, close editor
        if (selectedFile?.path === filePath) onFileClose();
        // Remove from modified map
        const next = new Map(modifiedFiles);
        next.delete(filePath);
        onModifiedFilesChange(next);
        onFilesChanged();
      } catch (err) {
        console.error("Delete error:", err);
      }
    },
    [
      projectId,
      selectedFile,
      modifiedFiles,
      onFileClose,
      onModifiedFilesChange,
      onFilesChanged,
      t,
    ],
  );

  const handleRenameSubmit = useCallback(async () => {
    if (!renaming || !renaming.name.trim() || !projectId) return;
    const dir = renaming.path.includes("/")
      ? renaming.path.substring(0, renaming.path.lastIndexOf("/"))
      : "";
    const newPath = dir
      ? `${dir}/${renaming.name.trim()}`
      : renaming.name.trim();
    if (newPath === renaming.path) {
      setRenaming(null);
      return;
    }

    const base = getBackendHttpBase();
    try {
      const resp = await authedBackendFetch(
        `${base}/project/${encodeURIComponent(projectId)}/rename-file`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ oldPath: renaming.path, newPath }),
        },
      );
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({ error: "Failed" }));
        console.error("Rename failed:", data.error);
        return;
      }
      setRenaming(null);
      onFilesChanged();
    } catch (err) {
      console.error("Rename error:", err);
    }
  }, [renaming, projectId, onFilesChanged]);

  // ─── Tree node renderer ──────────────────────────────────────
  const renderTreeNode = useCallback(
    (treeResult: ReturnType<typeof buildFileTree>, isSpec: boolean) =>
      // eslint-disable-next-line react/display-name
      ({
        node,
        expanded,
        hasChildren,
        elementProps,
      }: {
        node: { value: string; label: React.ReactNode };
        expanded: boolean;
        hasChildren: boolean;
        elementProps: React.HTMLAttributes<HTMLElement> & {
          style?: React.CSSProperties;
          onClick: (e: React.MouseEvent) => void;
        };
      }) => {
        const fileInfo = treeResult.fileMap.get(node.value);
        const isSelected = selectedFile?.path === node.value;
        const isHovered = hoveredFilePath === node.value;
        const hasModification = modifiedFiles.has(node.value);
        const isRenaming = renaming?.path === node.value;

        const bgColor = isSelected
          ? isSpec
            ? "var(--mantine-color-pink-9)"
            : isDark
              ? "#111"
              : "#dbeafe"
          : isHovered
            ? isDark
              ? "#151515"
              : "#eef0f4"
            : "transparent";
        const textColor =
          isSelected && isSpec ? "white" : isDark ? "#d4d4d4" : "#262626";
        const iconColor =
          isSelected && isSpec
            ? "white"
            : isSpec
              ? isDark
                ? "var(--mantine-color-pink-4)"
                : "var(--mantine-color-pink-7)"
              : isDark
                ? "#737373"
                : "#a3a3a3";

        // Inline rename mode
        if (isRenaming) {
          return (
            <Group gap={6} style={{ padding: "2px 8px", borderRadius: 6 }}>
              <TextInput
                ref={renameInputRef}
                size="xs"
                value={renaming.name}
                onChange={(e) =>
                  setRenaming({ ...renaming, name: e.currentTarget.value })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleRenameSubmit();
                  if (e.key === "Escape") setRenaming(null);
                }}
                onBlur={handleRenameSubmit}
                styles={{
                  input: {
                    height: 24,
                    minHeight: 24,
                    fontSize: 12,
                    fontFamily: "monospace",
                    backgroundColor: isDark ? "#1a1a1a" : "#fff",
                    border: `1px solid ${isDark ? "#3b82f6" : "#60a5fa"}`,
                    color: isDark ? "#fff" : "#000",
                  },
                }}
                style={{ flex: 1 }}
              />
              <ActionIcon
                size={18}
                variant="subtle"
                color="green"
                onClick={handleRenameSubmit}
              >
                <IconCheck size={12} />
              </ActionIcon>
              <ActionIcon
                size={18}
                variant="subtle"
                color="gray"
                onClick={() => setRenaming(null)}
              >
                <IconX size={12} />
              </ActionIcon>
            </Group>
          );
        }

        return (
          <Group
            gap={6}
            {...elementProps}
            style={{
              ...elementProps.style,
              paddingTop: 4,
              paddingBottom: 4,
              paddingRight: 8,
              borderRadius: 6,
              backgroundColor: bgColor,
              cursor: hasChildren ? "default" : "pointer",
              transition: "background-color 0.15s ease",
            }}
            onClick={(e) => {
              if (hasChildren) {
                elementProps.onClick(e);
              } else if (fileInfo) {
                handleFileClick(fileInfo);
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setContextMenu({
                x: e.clientX,
                y: e.clientY,
                path: node.value,
                isDir: hasChildren,
              });
            }}
            onMouseEnter={() => onHoverFile(node.value)}
            onMouseLeave={() => onHoverFile(null)}
          >
            {hasChildren ? (
              <IconChevronRight
                size={14}
                color={iconColor}
                style={{
                  transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
                  transition: "transform 0.15s ease",
                }}
              />
            ) : (
              <span style={{ width: 14, flexShrink: 0 }} />
            )}
            {hasChildren ? (
              <IconFolder
                size={16}
                color={isSpec ? iconColor : isDark ? "#facc15" : "#ca8a04"}
              />
            ) : isSpec ? (
              <IconFileText size={16} color={iconColor} />
            ) : (
              getFileIcon(String(node.label), iconColor)
            )}
            <Text size="sm" c={textColor} style={{ flex: 1 }}>
              {node.label}
            </Text>
            {!hasChildren && hasModification && (
              <Box
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  backgroundColor: "#3b82f6",
                  flexShrink: 0,
                }}
              />
            )}
            {!hasChildren && isSpec && (
              <Badge size="xs" color="pink" variant="light">
                SPEC
              </Badge>
            )}
          </Group>
        );
      },
    [
      selectedFile,
      hoveredFilePath,
      isDark,
      modifiedFiles,
      renaming,
      handleFileClick,
      handleRenameSubmit,
      onHoverFile,
    ],
  );

  // ─── Inline creation input row ────────────────────────────────
  const inlineCreateInput = creating ? (
    <Group gap={4} px={8} py={2} align="center">
      {creating.type === "folder" ? (
        <IconFolder size={14} color={isDark ? "#facc15" : "#ca8a04"} />
      ) : (
        <IconFilePlus size={14} color={isDark ? "#737373" : "#a3a3a3"} />
      )}
      <TextInput
        ref={newNameInputRef}
        size="xs"
        placeholder={
          creating.type === "file"
            ? t("filePlaceholder")
            : t("folderPlaceholder")
        }
        value={newName}
        onChange={(e) => setNewName(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") handleCreateSubmit();
          if (e.key === "Escape") {
            setCreating(null);
            setNewName("");
          }
        }}
        onBlur={() => {
          if (newName.trim()) handleCreateSubmit();
          else {
            setCreating(null);
            setNewName("");
          }
        }}
        styles={{
          input: {
            height: 24,
            minHeight: 24,
            fontSize: 12,
            fontFamily: "monospace",
            backgroundColor: isDark ? "#1a1a1a" : "#fff",
            border: `1px solid ${isDark ? "#3b82f6" : "#60a5fa"}`,
            color: isDark ? "#fff" : "#000",
          },
        }}
        style={{ flex: 1 }}
      />
    </Group>
  ) : null;

  // ─── Context Menu ─────────────────────────────────────────────
  const contextMenuEl = contextMenu ? (
    <Box
      style={{
        position: "fixed",
        top: contextMenu.y,
        left: contextMenu.x,
        zIndex: 9999,
        backgroundColor: isDark ? "#1a1630" : "#fff",
        border: `1px solid ${colors.border}`,
        borderRadius: 6,
        boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
        padding: 4,
        minWidth: 160,
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <Stack gap={0}>
        {contextMenu.isDir && (
          <>
            <Group
              gap={8}
              px={8}
              py={6}
              style={{
                borderRadius: 4,
                cursor: "pointer",
                ":hover": { backgroundColor: isDark ? "#2a2a2a" : "#f0f0f0" },
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLElement).style.backgroundColor = isDark
                  ? "#2a2a2a"
                  : "#f0f0f0";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLElement).style.backgroundColor =
                  "transparent";
              }}
              onClick={() => {
                setCreating({ type: "file", parentPath: contextMenu.path });
                setNewName("");
                setContextMenu(null);
              }}
            >
              <IconFilePlus size={14} color={colors.textMuted} />
              <Text size="xs" c={colors.text}>
                {t("newFile")}
              </Text>
            </Group>
            <Group
              gap={8}
              px={8}
              py={6}
              style={{
                borderRadius: 4,
                cursor: "pointer",
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLElement).style.backgroundColor = isDark
                  ? "#2a2a2a"
                  : "#f0f0f0";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLElement).style.backgroundColor =
                  "transparent";
              }}
              onClick={() => {
                setCreating({ type: "folder", parentPath: contextMenu.path });
                setNewName("");
                setContextMenu(null);
              }}
            >
              <IconFolderPlus size={14} color={colors.textMuted} />
              <Text size="xs" c={colors.text}>
                {t("newFolder")}
              </Text>
            </Group>
            <Box
              style={{
                height: 1,
                backgroundColor: colors.border,
                margin: "4px 0",
              }}
            />
          </>
        )}
        <Group
          gap={8}
          px={8}
          py={6}
          style={{
            borderRadius: 4,
            cursor: "pointer",
          }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLElement).style.backgroundColor = isDark
              ? "#2a2a2a"
              : "#f0f0f0";
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLElement).style.backgroundColor =
              "transparent";
          }}
          onClick={() => {
            const name = contextMenu.path.split("/").pop() || "";
            setRenaming({ path: contextMenu.path, name });
            setContextMenu(null);
          }}
        >
          <IconPencil size={14} color={colors.textMuted} />
          <Text size="xs" c={colors.text}>
            {t("rename")}
          </Text>
        </Group>
        <Group
          gap={8}
          px={8}
          py={6}
          style={{
            borderRadius: 4,
            cursor: "pointer",
          }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLElement).style.backgroundColor = isDark
              ? "#3b1111"
              : "#fee2e2";
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLElement).style.backgroundColor =
              "transparent";
          }}
          onClick={() => {
            handleDeleteFile(contextMenu.path);
            setContextMenu(null);
          }}
        >
          <IconTrash size={14} color="#ef4444" />
          <Text size="xs" c="#ef4444">
            {t("delete")}
          </Text>
        </Group>
      </Stack>
    </Box>
  ) : null;

  // ─── Tree panel content ───────────────────────────────────────
  const treeContent = (
    <ScrollArea style={{ height: "100%" }} p="md" scrollbarSize={8}>
      <Stack gap="md" style={{ paddingBottom: "96px" }}>
        {files.length > 0 && (
          <>
            {/* Project Files Tree */}
            {codeFiles.length > 0 && (
              <Box>
                <Group mb="xs" justify="space-between">
                  <Group gap={6}>
                    <IconFolder
                      size={18}
                      color={
                        isDark
                          ? "var(--mantine-color-gray-4)"
                          : "var(--mantine-color-dark-5)"
                      }
                    />
                    <Text
                      size="sm"
                      fw={600}
                      c={isDark ? "white" : "var(--mantine-color-dark-7)"}
                    >
                      {t("projectFiles")}
                    </Text>
                    <Badge size="sm" color="blue">
                      {codeFiles.length}
                    </Badge>
                  </Group>
                  {projectId && (
                    <Group gap={2}>
                      <Tooltip
                        label={t("newFile")}
                        withArrow
                        position="left"
                        openDelay={300}
                      >
                        <ActionIcon
                          size={22}
                          variant="subtle"
                          color="gray"
                          aria-label={t("newFile")}
                          onClick={() => {
                            setCreating({ type: "file", parentPath: "" });
                            setNewName("");
                          }}
                        >
                          <IconFilePlus size={14} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip
                        label={t("newFolder")}
                        withArrow
                        position="left"
                        openDelay={300}
                      >
                        <ActionIcon
                          size={22}
                          variant="subtle"
                          color="gray"
                          aria-label={t("newFolder")}
                          onClick={() => {
                            setCreating({ type: "folder", parentPath: "" });
                            setNewName("");
                          }}
                        >
                          <IconFolderPlus size={14} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  )}
                </Group>
                {inlineCreateInput}
                <Tree
                  data={codeTreeResult.tree}
                  tree={codeTree}
                  levelOffset={20}
                  renderNode={renderTreeNode(codeTreeResult, false)}
                />
              </Box>
            )}

            {/* Documentation Tree */}
            {specFiles.length > 0 && (
              <Box>
                <Group mb="xs">
                  <IconFileText
                    size={18}
                    color={
                      isDark
                        ? "var(--mantine-color-pink-4)"
                        : "var(--mantine-color-pink-7)"
                    }
                  />
                  <Text
                    size="sm"
                    fw={600}
                    c={isDark ? "white" : "var(--mantine-color-dark-7)"}
                  >
                    {t("documentation")}
                  </Text>
                  <Badge size="sm" color="pink">
                    {specFiles.length}
                  </Badge>
                </Group>
                <Tree
                  data={specTreeResult.tree}
                  tree={specTree}
                  levelOffset={20}
                  renderNode={renderTreeNode(specTreeResult, true)}
                />
              </Box>
            )}

            {/* Show create input at root if no files and creating at root */}
            {codeFiles.length === 0 && inlineCreateInput}
          </>
        )}
      </Stack>
    </ScrollArea>
  );

  if (files.length === 0) {
    return (
      <Tabs.Panel
        value="files"
        style={{
          flex: 1,
          position: "relative",
          overflow: "hidden",
          minHeight: 0,
        }}
      >
        <Box
          style={{
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Box style={{ opacity: 0.3 }}>
            <IconFolder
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
            {t("emptyTitle")}
          </Text>
          <Text size="xs" c="dimmed" mt={4} style={{ opacity: 0.5 }}>
            {t("emptyBody")}
          </Text>
        </Box>
      </Tabs.Panel>
    );
  }

  return (
    <Tabs.Panel
      value="files"
      style={{
        flex: 1,
        position: "relative",
        overflow: "hidden",
        minHeight: 0,
      }}
    >
      <Box style={{ height: "100%", position: "relative", display: "flex" }}>
        {selectedFile ? (
          <>
            <Box
              style={{
                width: "30%",
                minWidth: 180,
                maxWidth: 320,
                height: "100%",
                borderRight: `1px solid ${colors.border}`,
                flexShrink: 0,
                overflow: "hidden",
              }}
            >
              {treeContent}
            </Box>
            <Box
              style={{
                flex: 1,
                minWidth: 0,
                height: "100%",
                overflow: "hidden",
              }}
            >
              <FileEditorPanel
                file={selectedFile}
                projectId={projectId}
                isDark={isDark}
                colors={colors}
                modifiedFiles={modifiedFiles}
                onModifiedFilesChange={onModifiedFilesChange}
                onClose={onFileClose}
                onSuggest={onSuggest}
                onFileContentUpdate={onFileContentUpdate}
              />
            </Box>
          </>
        ) : (
          treeContent
        )}
      </Box>
      {contextMenuEl}
    </Tabs.Panel>
  );
}
