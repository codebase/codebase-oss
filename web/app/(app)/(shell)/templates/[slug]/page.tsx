"use client";

import { useState, useMemo, useCallback } from "react";
import {
  Box,
  Container,
  Title,
  Text,
  Group,
  Badge,
  Stack,
  Button,
  SimpleGrid,
  UnstyledButton,
  CopyButton,
  ActionIcon,
  ScrollArea,
  useMantineColorScheme,
  Tooltip,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconArrowLeft,
  IconArrowRight,
  IconRocket,
  IconCheck,
  IconFile,
  IconFolder,
  IconUser,
  IconEye,
  IconClipboard,
  IconBrandGithub,
  IconHeart,
  IconHeartFilled,
  IconFlag,
  IconChevronRight,
  IconBrandTwitter,
  IconBrandFacebook,
  IconLink,
  IconCalendar,
} from "@tabler/icons-react";
import { useParams, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import {
  getTemplateBySlug,
  getRelatedTemplates,
  CATEGORY_COLORS,
  COMPLEXITY_META,
  type TemplateDefinition,
} from "../templateData";
import { PREVIEW_MAP } from "../previewMap";
import { getTemplateAuthor, getTemplateCopy } from "../templateI18n";

// Tech-stack badge colors — colorful chips beat uniform gray
const TECH_COLORS: Record<string, string> = {
  HTML: "orange",
  CSS: "blue",
  JavaScript: "yellow",
  TypeScript: "cyan",
  React: "cyan",
  "Next.js": "gray",
  Vue: "green",
  Svelte: "orange",
  "Node.js": "green",
  Python: "yellow",
  Go: "cyan",
  Rust: "orange",
  GraphQL: "pink",
  REST: "teal",
  Convex: "violet",
  Supabase: "green",
  Tailwind: "cyan",
  Mantine: "indigo",
  PostgreSQL: "blue",
  SQLite: "gray",
};

// ─── File Tree ────────────────────────────────────────────────────────────

interface TreeNode {
  name: string;
  path: string;
  type: "file" | "folder";
  children?: TreeNode[];
}

function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const filePath of paths) {
    const parts = filePath.split("/");
    let current = root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const isLast = i === parts.length - 1;
      const existing = current.find((n) => n.name === part);

      if (existing) {
        if (!isLast && existing.children) {
          current = existing.children;
        }
      } else {
        const node: TreeNode = {
          name: part,
          path: parts.slice(0, i + 1).join("/"),
          type: isLast ? "file" : "folder",
          ...(isLast ? {} : { children: [] }),
        };
        current.push(node);
        if (!isLast && node.children) {
          current = node.children;
        }
      }
    }
  }

  // Sort: folders first, then files
  const sortTree = (nodes: TreeNode[]): TreeNode[] => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    nodes.forEach((n) => {
      if (n.children) sortTree(n.children);
    });
    return nodes;
  };

  return sortTree(root);
}

function FileTreeItem({
  node,
  depth,
  isDark,
  selectedFile,
  onSelectFile,
}: {
  node: TreeNode;
  depth: number;
  isDark: boolean;
  selectedFile?: string | null;
  onSelectFile?: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const isFolder = node.type === "folder";
  const isSelected = !isFolder && selectedFile === node.path;

  const extension = isFolder ? "" : node.name.split(".").pop() || "";
  const fileColors: Record<string, string> = {
    html: "#e44d26",
    css: "#264de4",
    js: "#f7df1e",
    json: "#5b9bd5",
    md: "#519aba",
  };
  const iconColor = fileColors[extension] || (isDark ? "#666" : "#999");

  return (
    <>
      <UnstyledButton
        onClick={() => {
          if (isFolder) setExpanded(!expanded);
          else if (onSelectFile) onSelectFile(node.path);
        }}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "4px 8px",
          paddingLeft: 8 + depth * 16,
          borderRadius: 4,
          fontSize: 13,
          fontFamily: "'SF Mono', 'Fira Code', 'Cascadia Code', monospace",
          color: isDark ? "#e5e5e5" : "#333",
          width: "100%",
          cursor: "pointer",
          transition: "background 0.1s ease",
          backgroundColor: isSelected
            ? isDark
              ? "rgba(59,130,246,0.15)"
              : "rgba(37,99,235,0.08)"
            : "transparent",
          border: isSelected
            ? `1px solid ${isDark ? "rgba(59,130,246,0.3)" : "rgba(37,99,235,0.2)"}`
            : "1px solid transparent",
        }}
        onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
          if (!isSelected)
            e.currentTarget.style.background = isDark
              ? "rgba(255,255,255,0.05)"
              : "rgba(0,0,0,0.03)";
        }}
        onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
          if (!isSelected) e.currentTarget.style.background = "transparent";
        }}
      >
        {isFolder ? (
          <IconFolder size={14} color={isDark ? "#60a5fa" : "#3b82f6"} />
        ) : (
          <IconFile size={14} color={isSelected ? "#3b82f6" : iconColor} />
        )}
        <span style={{ fontWeight: isSelected ? 600 : 400 }}>{node.name}</span>
        {isFolder && (
          <span
            style={{
              marginLeft: "auto",
              fontSize: 10,
              color: isDark ? "#555" : "#aaa",
            }}
          >
            {expanded ? "▾" : "▸"}
          </span>
        )}
      </UnstyledButton>
      {isFolder &&
        expanded &&
        node.children?.map((child) => (
          <FileTreeItem
            key={child.path}
            node={child}
            depth={depth + 1}
            isDark={isDark}
            selectedFile={selectedFile}
            onSelectFile={onSelectFile}
          />
        ))}
    </>
  );
}

// ─── Related Template Card ────────────────────────────────────────────────

function RelatedCard({
  template,
  isDark,
}: {
  template: TemplateDefinition;
  isDark: boolean;
}) {
  const catColor = CATEGORY_COLORS[template.category];
  const t = useTranslations("templates");
  const copy = getTemplateCopy(template, t);
  return (
    <Link
      href={`/templates/${template.slug}`}
      style={{ textDecoration: "none" }}
    >
      <Box
        style={{
          background: isDark ? "#111" : "#fff",
          border: `1px solid ${isDark ? "#222" : "#e5e5e5"}`,
          borderRadius: 10,
          padding: 16,
          cursor: "pointer",
          transition: "all 0.2s ease",
        }}
        onMouseEnter={(e: React.MouseEvent<HTMLDivElement>) => {
          e.currentTarget.style.borderColor = isDark ? "#333" : "#ccc";
          e.currentTarget.style.transform = "translateY(-2px)";
        }}
        onMouseLeave={(e: React.MouseEvent<HTMLDivElement>) => {
          e.currentTarget.style.borderColor = isDark ? "#222" : "#e5e5e5";
          e.currentTarget.style.transform = "translateY(0)";
        }}
      >
        <Text size="sm" fw={600} c={isDark ? "white" : "black"} mb={4}>
          {copy.title}
        </Text>
        <Text size="xs" c="dimmed" lineClamp={2} mb={8}>
          {copy.description}
        </Text>
        <Group gap={6}>
          {catColor && (
            <Badge
              size="xs"
              variant="light"
              styles={{
                root: {
                  backgroundColor: isDark ? catColor.bgDark : catColor.bg,
                  color: isDark ? catColor.fgDark : catColor.fg,
                  border: "none",
                },
              }}
            >
              {t(`categories.${template.category}`)}
            </Badge>
          )}
          <Text size="xs" c="dimmed">
            {template.categoryLabel}
          </Text>
        </Group>
      </Box>
    </Link>
  );
}

// ─── Detail Page ──────────────────────────────────────────────────────────

export default function TemplateDetailPage() {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === "dark";
  const params = useParams();
  const router = useRouter();
  const t = useTranslations("templates");
  const locale = useLocale();
  const numberFormatter = useMemo(
    () => new Intl.NumberFormat(locale),
    [locale],
  );
  const slug = params?.slug as string;

  const template = getTemplateBySlug(slug);
  const relatedTemplates = template ? getRelatedTemplates(template) : [];

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [liked, setLiked] = useState(false);

  const handleCopyLink = useCallback(() => {
    navigator.clipboard.writeText(window.location.href);
    notifications.show({
      title: t("notifications.linkCopiedTitle"),
      message: t("notifications.linkCopiedMessage"),
      color: "teal",
      autoClose: 2000,
    });
  }, [t]);

  const fileTree = useMemo(
    () => (template ? buildFileTree(template.fileManifest) : []),
    [template],
  );

  // Generate placeholder content for files based on extension
  const getFilePreview = useCallback(
    (filePath: string): string => {
      const ext = filePath.split(".").pop() || "";
      const name = filePath.split("/").pop() || filePath;
      const copy = template ? getTemplateCopy(template, t) : null;
      const commentMap: Record<string, [string, string]> = {
        html: ["<!--", "-->"],
        css: ["/*", "*/"],
        js: ["/*", "*/"],
        json: ["", ""],
        md: ["", ""],
        ts: ["/*", "*/"],
        tsx: ["/*", "*/"],
      };
      const [cs, ce] = commentMap[ext] ?? ["/*", "*/"];

      if (ext === "html") {
        return `<!DOCTYPE html>\n<html lang="${locale}">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${copy?.title || t("metadata.title")}</title>\n  <link rel="stylesheet" href="styles/tokens.css" />\n  <link rel="stylesheet" href="styles/components.css" />\n</head>\n<body>\n  ${cs} ${copy?.title || t("metadata.title")} - Main entry ${ce}\n  <div id="app"></div>\n  <script src="scripts/main.js"><\/script>\n</body>\n</html>`;
      }
      if (ext === "css") {
        return `${cs}\n * ${name} — ${copy?.title}\n * Auto-generated template styles\n ${ce}\n\n:root {\n  --primary: #3b82f6;\n  --bg: #0a0a0a;\n  --text: #e5e5e5;\n  --border: #1e1e1e;\n}\n\n/* Component styles will be generated here */`;
      }
      if (ext === "js") {
        return `${cs}\n * ${name} — ${copy?.title}\n * Auto-generated template script\n ${ce}\n\n'use strict';\n\ndocument.addEventListener('DOMContentLoaded', () => {\n  console.log('${copy?.title} initialized');\n  // Template logic will be generated here\n});`;
      }
      if (ext === "json") {
        return `{\n  "name": "${template?.slug || "template"}",\n  "version": "1.0.0",\n  "description": "${copy?.description || ""}"\n}`;
      }
      if (ext === "md") {
        return `# ${name.replace(".md", "")}\n\n${copy?.description || t("metadata.description")}\n\n## Getting Started\n\nUse this template to get started quickly.\n`;
      }
      return `${cs} ${name} — placeholder content ${ce}\n`;
    },
    [locale, template, t],
  );

  const handleUseTemplate = useCallback(() => {
    if (!template) return;

    const newSessionId = crypto.randomUUID();
    const copy = getTemplateCopy(template, t);
    const templatePrompt = [
      `Build a ${copy.title} project.`,
      "",
      `Description: ${copy.longDescription}`,
      "",
      `Key features to include:`,
      ...copy.features.map((f) => `- ${f}`),
      "",
      `Tech stack: ${template.techStack.join(", ")}`,
      `Complexity: ${template.complexity}`,
      "",
      "Please create a complete, production-ready implementation with all the features listed above.",
      "Use clean, well-structured code with proper styling and responsive design.",
    ].join("\n");

    localStorage.setItem("codebase_sessionId", newSessionId);
    localStorage.setItem("codebase_template_prompt", templatePrompt);
    localStorage.setItem("codebase_template_name", copy.title);

    notifications.show({
      title: t("notifications.usingTitle", { title: copy.title }),
      message: t("notifications.usingMessage"),
      color: "blue",
      autoClose: 3000,
    });

    router.push("/workspace");
  }, [template, router, t]);

  // Quick Build — auto-submits in workspace, skipping review
  const handleQuickBuild = useCallback(() => {
    if (!template) return;

    const newSessionId = crypto.randomUUID();
    const copy = getTemplateCopy(template, t);
    const templatePrompt = [
      `Build a ${copy.title} project.`,
      "",
      `Description: ${copy.longDescription}`,
      "",
      `Key features to include:`,
      ...copy.features.map((f) => `- ${f}`),
      "",
      `Tech stack: ${template.techStack.join(", ")}`,
      `Complexity: ${template.complexity}`,
      "",
      "Please create a complete, production-ready implementation with all the features listed above.",
      "Use clean, well-structured code with proper styling and responsive design.",
    ].join("\n");

    localStorage.setItem("codebase_sessionId", newSessionId);
    localStorage.setItem("codebase_template_prompt", templatePrompt);
    localStorage.setItem("codebase_template_name", copy.title);
    localStorage.setItem("codebase_quick_build", "1");

    notifications.show({
      title: t("notifications.quickBuildingTitle", { title: copy.title }),
      message: t("notifications.quickBuildingMessage"),
      color: "indigo",
      autoClose: 3000,
    });

    router.push("/workspace");
  }, [template, router, t]);

  if (!template) {
    return (
      <>
        <Box
          style={{
            minHeight: "100vh",
            backgroundColor: isDark ? "#060010" : "#eef0f4",
          }}
        >
          <Container size="md" py={120}>
            <Stack align="center" gap="md">
              <Title order={3} c={isDark ? "white" : "black"}>
                {t("detail.notFound.title")}
              </Title>
              <Text c="dimmed">
                {t("detail.notFound.description", { slug })}
              </Text>
              <Button
                component={Link}
                href="/templates"
                variant="light"
                leftSection={<IconArrowLeft size={14} />}
              >
                {t("detail.actions.backToTemplates")}
              </Button>
            </Stack>
          </Container>
        </Box>
      </>
    );
  }

  const catColor = CATEGORY_COLORS[template.category];
  const compMeta = COMPLEXITY_META[template.complexity];
  const templateCopy = getTemplateCopy(template, t);
  const templateAuthor = getTemplateAuthor(template, t);
  const PreviewComponent = PREVIEW_MAP[template.id];

  return (
    <>
      <Box
        style={{
          minHeight: "100vh",
          backgroundColor: isDark ? "#060010" : "#eef0f4",
        }}
      >
        <Container size="xl" py="md">
          <Stack gap="lg">
            {/* Breadcrumb */}
            <Group gap={6}>
              <Link href="/templates" style={{ textDecoration: "none" }}>
                <Text size="xs" c="dimmed" style={{ cursor: "pointer" }}>
                  {t("metadata.title")}
                </Text>
              </Link>
              <IconChevronRight size={10} style={{ opacity: 0.4 }} />
              <Text size="xs" c="dimmed">
                {t(`categories.${template.category}`)}
              </Text>
              <IconChevronRight size={10} style={{ opacity: 0.4 }} />
              <Text size="xs" fw={500} c={isDark ? "#ccc" : "#333"}>
                {templateCopy.title}
              </Text>
            </Group>

            {/* Title + Stats + Actions */}
            <Box
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 16,
                flexWrap: "wrap",
              }}
            >
              <Stack gap={6} style={{ flex: 1 }}>
                <Title
                  order={2}
                  fw={700}
                  c={isDark ? "white" : "black"}
                  style={{ fontSize: 28 }}
                >
                  {templateCopy.title}
                </Title>
                <Group gap="md">
                  <Group gap={6}>
                    <div
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: "50%",
                        background: isDark ? "rgba(59,130,246,0.2)" : "#dbeafe",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <IconUser
                        size={12}
                        color={isDark ? "#60a5fa" : "#2563eb"}
                      />
                    </div>
                    <Text size="sm" c={isDark ? "#ccc" : "#333"} fw={500}>
                      {templateAuthor}
                    </Text>
                  </Group>
                  <Text size="sm" c="dimmed">
                    {t("price.free")}
                  </Text>
                </Group>
              </Stack>

              <Group gap={8}>
                <Tooltip label={t("detail.actions.report")}>
                  <UnstyledButton
                    aria-label={t("detail.actions.report")}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 8,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      border: `1px solid ${isDark ? "#2a2a2a" : "#ddd"}`,
                      color: isDark ? "#888" : "#666",
                      transition: "all 0.15s ease",
                    }}
                    onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                      e.currentTarget.style.borderColor = isDark
                        ? "#444"
                        : "#bbb";
                    }}
                    onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                      e.currentTarget.style.borderColor = isDark
                        ? "#2a2a2a"
                        : "#ddd";
                    }}
                  >
                    <IconFlag size={16} />
                  </UnstyledButton>
                </Tooltip>
                <Tooltip
                  label={
                    liked
                      ? t("detail.actions.unlike")
                      : t("detail.actions.like")
                  }
                >
                  <UnstyledButton
                    aria-label={
                      liked
                        ? t("detail.actions.unlike")
                        : t("detail.actions.like")
                    }
                    onClick={() => setLiked(!liked)}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 8,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      border: `1px solid ${liked ? (isDark ? "#ef4444" : "#ef4444") : isDark ? "#2a2a2a" : "#ddd"}`,
                      color: liked ? "#ef4444" : isDark ? "#888" : "#666",
                      transition: "all 0.15s ease",
                    }}
                  >
                    {liked ? (
                      <IconHeartFilled size={16} />
                    ) : (
                      <IconHeart size={16} />
                    )}
                  </UnstyledButton>
                </Tooltip>
                <Button
                  size="sm"
                  color="indigo"
                  radius="md"
                  leftSection={<IconRocket size={16} />}
                  onClick={handleQuickBuild}
                  styles={{
                    root: {
                      fontWeight: 600,
                      height: 36,
                    },
                  }}
                >
                  {t("actions.quickBuild")}
                </Button>
                <Button
                  size="sm"
                  color="dark"
                  radius="md"
                  leftSection={<IconArrowRight size={16} />}
                  onClick={handleUseTemplate}
                  styles={{
                    root: {
                      backgroundColor: isDark ? "#fff" : "#000",
                      color: isDark ? "#000" : "#fff",
                      fontWeight: 600,
                      height: 36,
                    },
                  }}
                >
                  {t("actions.useTemplate")}
                </Button>
              </Group>
            </Box>

            {/* Large Preview — glow-backed browser frame with the actual mockup */}
            <Box style={{ position: "relative", padding: "32px 0" }}>
              {/* Category-tinted glow backdrop */}
              <div
                aria-hidden
                style={{
                  position: "absolute",
                  inset: 0,
                  background: catColor
                    ? `radial-gradient(60% 80% at 30% 40%, ${isDark ? catColor.bgDark : catColor.bg} 0%, transparent 70%), radial-gradient(50% 70% at 75% 70%, ${isDark ? "rgba(139,92,246,0.18)" : "rgba(139,92,246,0.08)"} 0%, transparent 70%)`
                    : `radial-gradient(60% 80% at 30% 40%, ${isDark ? "rgba(59,130,246,0.18)" : "rgba(59,130,246,0.08)"} 0%, transparent 70%)`,
                  filter: "blur(20px)",
                  pointerEvents: "none",
                }}
              />

              <Box
                style={{
                  position: "relative",
                  borderRadius: 14,
                  overflow: "hidden",
                  border: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
                  backgroundColor: isDark ? "#0d1117" : "#fff",
                  boxShadow: isDark
                    ? "0 24px 80px rgba(0,0,0,0.5), 0 4px 20px rgba(59,130,246,0.08)"
                    : "0 24px 80px rgba(0,0,0,0.12), 0 4px 20px rgba(0,0,0,0.04)",
                }}
              >
                {/* Browser chrome */}
                <Box
                  style={{
                    height: 36,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "0 12px",
                    borderBottom: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
                    backgroundColor: isDark ? "#161b22" : "#f0f0f0",
                  }}
                >
                  <div style={{ display: "flex", gap: 6 }}>
                    <div
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: "50%",
                        background: "#ff5f57",
                      }}
                    />
                    <div
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: "50%",
                        background: "#febc2e",
                      }}
                    />
                    <div
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: "50%",
                        background: "#28c840",
                      }}
                    />
                  </div>
                  <div
                    style={{
                      flex: 1,
                      maxWidth: 400,
                      height: 22,
                      borderRadius: 6,
                      margin: "0 auto",
                      background: isDark
                        ? "rgba(255,255,255,0.06)"
                        : "rgba(0,0,0,0.05)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      size="10px"
                      c="dimmed"
                      style={{ fontFamily: "monospace" }}
                    >
                      {template.slug}.localhost:5173
                    </Text>
                  </div>
                </Box>

                {/* Preview content — render the actual mockup, scaled up to fill */}
                <Box
                  style={{
                    minHeight: 440,
                    padding: 24,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: isDark
                      ? "linear-gradient(180deg, #0d1117 0%, #0a0d14 100%)"
                      : "linear-gradient(180deg, #fafbfd 0%, #f3f5f9 100%)",
                  }}
                >
                  {PreviewComponent ? (
                    // Previews are designed at ~200px tall. Scale 2x for hero impact,
                    // and compensate the layout box so siblings don't see negative space.
                    <div
                      style={{
                        width: 400,
                        height: 400,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <div
                        style={{
                          width: 400,
                          transform: "scale(2.0)",
                          transformOrigin: "center center",
                        }}
                      >
                        <PreviewComponent />
                      </div>
                    </div>
                  ) : (
                    <Stack align="center" gap={8}>
                      <IconEye size={32} style={{ opacity: 0.2 }} />
                      <Text size="sm" c="dimmed">
                        {t("detail.previewComingSoon")}
                      </Text>
                    </Stack>
                  )}
                </Box>
              </Box>

              {/* Stats strip — adds maturity, pulls eye down to content */}
              <SimpleGrid
                cols={{ base: 2, sm: 4 }}
                spacing="md"
                mt="lg"
                style={{ position: "relative" }}
              >
                {[
                  {
                    label: t("detail.stats.files"),
                    value: numberFormatter.format(template.fileManifest.length),
                  },
                  {
                    label: t("detail.stats.stack"),
                    value: t("counts.tools", {
                      count: template.techStack.length,
                      formattedCount: numberFormatter.format(
                        template.techStack.length,
                      ),
                    }),
                  },
                  {
                    label: t("detail.stats.complexity"),
                    value: t(`complexity.${template.complexity}`),
                  },
                  {
                    label: t("detail.stats.license"),
                    value: t("detail.stats.licenseValue"),
                  },
                ].map((s) => (
                  <Box
                    key={s.label}
                    style={{
                      padding: "12px 16px",
                      borderRadius: 10,
                      border: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
                      background: isDark
                        ? "rgba(20,15,40,0.4)"
                        : "rgba(255,255,255,0.7)",
                      backdropFilter: "blur(8px)",
                    }}
                  >
                    <Text
                      size="10px"
                      c="dimmed"
                      tt="uppercase"
                      fw={600}
                      style={{ letterSpacing: 0.5 }}
                    >
                      {s.label}
                    </Text>
                    <Text
                      size="md"
                      fw={700}
                      c={isDark ? "white" : "black"}
                      mt={2}
                    >
                      {s.value}
                    </Text>
                  </Box>
                ))}
              </SimpleGrid>
            </Box>

            {/* About + Sidebar */}
            <Box style={{ display: "flex", gap: 48, flexWrap: "wrap" }}>
              {/* Left: About */}
              <Box style={{ flex: "1 1 500px", minWidth: 0 }}>
                <Text size="sm" fw={700} c={isDark ? "white" : "black"} mb={12}>
                  {t("detail.sections.about")}
                </Text>
                <Text size="sm" c="dimmed" style={{ lineHeight: 1.8 }} mb="lg">
                  {templateCopy.longDescription}
                </Text>

                <Text size="sm" fw={700} c={isDark ? "white" : "black"} mb={10}>
                  {t("detail.sections.included")}
                </Text>
                <Stack gap={6} mb="lg">
                  {templateCopy.features.map((feature, i) => (
                    <Group key={i} gap={8} wrap="nowrap">
                      <Box
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: "50%",
                          background: isDark
                            ? "rgba(59,130,246,0.15)"
                            : "#dbeafe",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <IconCheck size={10} color="#3b82f6" />
                      </Box>
                      <Text size="sm" c={isDark ? "#ccc" : "#444"}>
                        {feature}
                      </Text>
                    </Group>
                  ))}
                </Stack>

                {/* File Browser */}
                <Text size="sm" fw={600} c={isDark ? "#ccc" : "#333"} mb={8}>
                  {t("detail.sections.files", {
                    count: template.fileManifest.length,
                    formattedCount: numberFormatter.format(
                      template.fileManifest.length,
                    ),
                  })}
                </Text>
                <Box
                  style={{
                    display: "flex",
                    border: `1px solid ${isDark ? "#1a1a1a" : "#e5e5e5"}`,
                    borderRadius: 10,
                    overflow: "hidden",
                    minHeight: 360,
                  }}
                >
                  {/* File tree sidebar */}
                  <Box
                    style={{
                      width: 240,
                      flexShrink: 0,
                      background: isDark ? "#0c0816" : "#eef0f4",
                      borderRight: `1px solid ${isDark ? "#1a1a1a" : "#e5e5e5"}`,
                      overflow: "auto",
                    }}
                  >
                    <Group
                      gap={6}
                      px={12}
                      py={8}
                      style={{
                        borderBottom: `1px solid ${isDark ? "#1a1a1a" : "#e5e5e5"}`,
                      }}
                    >
                      <IconBrandGithub
                        size={14}
                        color={isDark ? "#666" : "#aaa"}
                      />
                      <Text size="xs" fw={500} c="dimmed">
                        {template.slug}
                      </Text>
                    </Group>
                    <Box p={4}>
                      <Stack gap={0}>
                        {fileTree.map((node) => (
                          <FileTreeItem
                            key={node.path}
                            node={node}
                            depth={0}
                            isDark={isDark}
                            selectedFile={selectedFile}
                            onSelectFile={setSelectedFile}
                          />
                        ))}
                      </Stack>
                    </Box>
                  </Box>

                  {/* File viewer */}
                  <Box
                    style={{
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                      background: isDark ? "#0d1117" : "#fff",
                    }}
                  >
                    {selectedFile ? (
                      <>
                        {/* Viewer header */}
                        <Group
                          justify="space-between"
                          px={12}
                          py={6}
                          style={{
                            borderBottom: `1px solid ${isDark ? "#1a1a1a" : "#e5e5e5"}`,
                            flexShrink: 0,
                          }}
                        >
                          <Group gap={6}>
                            <IconFile
                              size={13}
                              color={isDark ? "#888" : "#666"}
                            />
                            <Text
                              size="xs"
                              fw={500}
                              c={isDark ? "#ccc" : "#333"}
                              style={{ fontFamily: "monospace" }}
                            >
                              {selectedFile}
                            </Text>
                          </Group>
                          <Group gap={4}>
                            <CopyButton value={getFilePreview(selectedFile)}>
                              {({ copied, copy }) => (
                                <Tooltip
                                  label={
                                    copied
                                      ? t("detail.actions.copied")
                                      : t("detail.actions.copyFileContent")
                                  }
                                >
                                  <ActionIcon
                                    aria-label={
                                      copied
                                        ? t("detail.actions.copied")
                                        : t("detail.actions.copyFileContent")
                                    }
                                    size="sm"
                                    variant="subtle"
                                    color={copied ? "green" : "gray"}
                                    onClick={copy}
                                  >
                                    {copied ? (
                                      <IconCheck size={13} />
                                    ) : (
                                      <IconClipboard size={13} />
                                    )}
                                  </ActionIcon>
                                </Tooltip>
                              )}
                            </CopyButton>
                            <CopyButton value={selectedFile}>
                              {({ copied, copy }) => (
                                <Tooltip
                                  label={
                                    copied
                                      ? t("detail.actions.copied")
                                      : t("detail.actions.copyFilePath")
                                  }
                                >
                                  <ActionIcon
                                    aria-label={
                                      copied
                                        ? t("detail.actions.copied")
                                        : t("detail.actions.copyFilePath")
                                    }
                                    size="sm"
                                    variant="subtle"
                                    color={copied ? "green" : "gray"}
                                    onClick={copy}
                                  >
                                    {copied ? (
                                      <IconCheck size={13} />
                                    ) : (
                                      <IconLink size={13} />
                                    )}
                                  </ActionIcon>
                                </Tooltip>
                              )}
                            </CopyButton>
                          </Group>
                        </Group>
                        {/* Code content */}
                        <ScrollArea style={{ flex: 1 }} scrollbarSize={6}>
                          <pre
                            style={{
                              margin: 0,
                              padding: 16,
                              fontSize: 12,
                              lineHeight: 1.6,
                              fontFamily:
                                "'SF Mono', 'Fira Code', 'Cascadia Code', monospace",
                              color: isDark ? "#e6edf3" : "#24292f",
                              whiteSpace: "pre-wrap",
                              wordBreak: "break-word",
                            }}
                          >
                            {getFilePreview(selectedFile)
                              .split("\n")
                              .map((line, i) => (
                                <div key={i} style={{ display: "flex" }}>
                                  <span
                                    style={{
                                      display: "inline-block",
                                      width: 40,
                                      textAlign: "right",
                                      paddingRight: 12,
                                      marginRight: 12,
                                      color: isDark ? "#484f58" : "#bbb",
                                      borderRight: `1px solid ${isDark ? "#21262d" : "#eee"}`,
                                      userSelect: "none",
                                      flexShrink: 0,
                                    }}
                                  >
                                    {i + 1}
                                  </span>
                                  <span>{line}</span>
                                </div>
                              ))}
                          </pre>
                        </ScrollArea>
                      </>
                    ) : (
                      <Box
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flex: 1,
                        }}
                      >
                        <Stack align="center" gap={8}>
                          <IconEye size={24} style={{ opacity: 0.15 }} />
                          <Text size="xs" c="dimmed">
                            {t("detail.selectFile")}
                          </Text>
                        </Stack>
                      </Box>
                    )}
                  </Box>
                </Box>
              </Box>

              {/* Right: Sidebar */}
              <Box style={{ flex: "0 0 260px" }}>
                <Stack gap="lg">
                  {/* Tags */}
                  <Box>
                    <Text
                      size="sm"
                      fw={600}
                      c={isDark ? "white" : "black"}
                      mb={8}
                    >
                      {t("detail.sections.tags")}
                    </Text>
                    <Group gap={6}>
                      {catColor && (
                        <Badge
                          size="sm"
                          variant="light"
                          styles={{
                            root: {
                              backgroundColor: isDark
                                ? catColor.bgDark
                                : catColor.bg,
                              color: isDark ? catColor.fgDark : catColor.fg,
                              border: "none",
                            },
                          }}
                        >
                          {t(`categories.${template.category}`)}
                        </Badge>
                      )}
                      {template.techStack.map((t) => (
                        <Badge
                          key={t}
                          size="sm"
                          variant="light"
                          color={TECH_COLORS[t] ?? "gray"}
                        >
                          {t}
                        </Badge>
                      ))}
                      {compMeta && (
                        <Badge size="sm" variant="dot" color={compMeta.dot}>
                          {t(`complexity.${template.complexity}`)}
                        </Badge>
                      )}
                    </Group>
                  </Box>

                  <Box
                    style={{
                      borderTop: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
                      paddingTop: 16,
                    }}
                  >
                    <Text
                      size="sm"
                      fw={600}
                      c={isDark ? "white" : "black"}
                      mb={8}
                    >
                      {t("detail.sections.share")}
                    </Text>
                    <Group gap={8}>
                      <Tooltip label={t("detail.actions.copyLink")}>
                        <UnstyledButton
                          aria-label={t("detail.actions.copyLink")}
                          onClick={handleCopyLink}
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 8,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            border: `1px solid ${isDark ? "#2a2a2a" : "#ddd"}`,
                            color: isDark ? "#888" : "#666",
                          }}
                        >
                          <IconLink size={16} />
                        </UnstyledButton>
                      </Tooltip>
                      <Tooltip label={t("detail.actions.shareOnX")}>
                        <UnstyledButton
                          aria-label={t("detail.actions.shareOnX")}
                          onClick={() =>
                            window.open(
                              `https://x.com/intent/tweet?text=${encodeURIComponent(templateCopy.title)}&url=${encodeURIComponent(window.location.href)}`,
                              "_blank",
                            )
                          }
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 8,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            border: `1px solid ${isDark ? "#2a2a2a" : "#ddd"}`,
                            color: isDark ? "#888" : "#666",
                          }}
                        >
                          <IconBrandTwitter size={16} />
                        </UnstyledButton>
                      </Tooltip>
                      <Tooltip label={t("detail.actions.shareOnFacebook")}>
                        <UnstyledButton
                          aria-label={t("detail.actions.shareOnFacebook")}
                          onClick={() =>
                            window.open(
                              `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(window.location.href)}`,
                              "_blank",
                            )
                          }
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 8,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            border: `1px solid ${isDark ? "#2a2a2a" : "#ddd"}`,
                            color: isDark ? "#888" : "#666",
                          }}
                        >
                          <IconBrandFacebook size={16} />
                        </UnstyledButton>
                      </Tooltip>
                    </Group>
                  </Box>

                  <Box
                    style={{
                      borderTop: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
                      paddingTop: 16,
                    }}
                  >
                    <Group gap={6}>
                      <IconCalendar size={12} style={{ opacity: 0.4 }} />
                      <Text size="xs" c="dimmed">
                        {t("detail.lastUpdated")}
                      </Text>
                    </Group>
                  </Box>
                </Stack>
              </Box>
            </Box>

            {/* Related Templates */}
            {relatedTemplates.length > 0 && (
              <Box
                mt="xl"
                pt="xl"
                style={{
                  borderTop: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
                }}
              >
                <Text size="sm" fw={600} c={isDark ? "white" : "black"} mb={12}>
                  {t("detail.sections.related")}
                </Text>
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
                  {relatedTemplates.map((t) => (
                    <RelatedCard key={t.id} template={t} isDark={isDark} />
                  ))}
                </SimpleGrid>
              </Box>
            )}
          </Stack>
        </Container>
      </Box>
    </>
  );
}
