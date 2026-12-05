"use client";

import { useState, useMemo, useCallback } from "react";
import {
  Box,
  Container,
  Title,
  Text,
  SimpleGrid,
  Stack,
  Group,
  Badge,
  ScrollArea,
  UnstyledButton,
  TextInput,
  Modal,
  Button,
  useMantineColorScheme,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useDisclosure } from "@mantine/hooks";
import {
  IconSearch,
  IconTemplate,
  IconGitFork,
  IconCheck,
  IconArrowRight,
  IconStar,
  IconRocket,
  IconEye,
  IconX,
  IconFile,
  IconUser,
  IconChevronRight,
  IconPlus,
} from "@tabler/icons-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { getOrCreateAnonId } from "@/app/(app)/workspace/utils";
import {
  TEMPLATES,
  CATEGORIES,
  CATEGORY_COLORS,
  COMPLEXITY_META,
  type TemplateDefinition,
} from "./templateData";
import { PREVIEW_MAP } from "./previewMap";
import { getTemplateAuthor, getTemplateCopy } from "./templateI18n";

// ─── Config from shared module (re-used by detail page) ──────────────────
// Types, CATEGORIES, CATEGORY_COLORS, COMPLEXITY_META, TEMPLATES imported above

const previewBg = "#0d1117";

// ─── Template Card ────────────────────────────────────────────────────────

function TemplateCard({
  template: t,
  isDark,
  onUseTemplate,
  onQuickBuild,
  onCardClick,
}: {
  template: TemplateDefinition;
  isDark: boolean;
  onUseTemplate: (template: TemplateDefinition) => void;
  onQuickBuild: (template: TemplateDefinition) => void;
  onCardClick: (template: TemplateDefinition) => void;
}) {
  const PreviewComponent = PREVIEW_MAP[t.id];
  const catColor = CATEGORY_COLORS[t.category];
  const compMeta = COMPLEXITY_META[t.complexity];
  const tx = useTranslations("templates");
  const copy = getTemplateCopy(t, tx);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        borderRadius: 12,
        overflow: "hidden",
        border: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
        backgroundColor: isDark ? "#111" : "#fff",
        transition: "all 0.25s ease",
        cursor: "pointer",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = isDark ? "#3b82f6" : "#2563eb";
        e.currentTarget.style.transform = "translateY(-3px)";
        e.currentTarget.style.boxShadow = isDark
          ? "0 8px 32px rgba(59,130,246,0.15)"
          : "0 8px 32px rgba(0,0,0,0.1)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = isDark ? "#1a1630" : "#e5e5e5";
        e.currentTarget.style.transform = "translateY(0)";
        e.currentTarget.style.boxShadow = "none";
      }}
      onClick={() => onCardClick(t)}
    >
      {/* Mini preview */}
      <Box style={{ padding: 8 }} aria-hidden="true" data-a11y-preview="true">
        {PreviewComponent ? (
          <PreviewComponent />
        ) : (
          <div
            style={{ height: 200, background: previewBg, borderRadius: 8 }}
          />
        )}
      </Box>

      {/* Info */}
      <Box
        style={{
          padding: "10px 14px 14px",
          borderTop: `1px solid ${isDark ? "#1a1630" : "#eee"}`,
          display: "flex",
          flexDirection: "column",
          gap: 6,
          flex: 1,
        }}
      >
        {/* Title row */}
        <Group justify="space-between" align="center" gap={4}>
          <Text fw={600} size="sm" c={isDark ? "white" : "black"} lineClamp={1}>
            {copy.title}
          </Text>
          {t.verified && (
            <div
              style={{
                width: 16,
                height: 16,
                borderRadius: "50%",
                background: isDark ? "rgba(59,130,246,0.2)" : "#dbeafe",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <IconCheck size={10} color={isDark ? "#60a5fa" : "#2563eb"} />
            </div>
          )}
        </Group>

        {/* Description */}
        <Text size="xs" c="dimmed" lineClamp={2} style={{ lineHeight: 1.5 }}>
          {copy.description}
        </Text>

        {/* Category + complexity */}
        <Group gap={6}>
          {catColor && (
            <Badge
              size="xs"
              radius="sm"
              styles={{
                root: {
                  background: isDark ? catColor.bgDark : catColor.bg,
                  color: isDark ? catColor.fgDark : catColor.fg,
                  border: "none",
                  fontWeight: 500,
                  textTransform: "none",
                },
              }}
            >
              {tx(`categories.${t.category}`)}
            </Badge>
          )}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              fontSize: 10,
              color: isDark ? "#888" : "#666",
            }}
          >
            <div
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: compMeta?.dot ?? "#888",
              }}
            />
            {tx(`complexity.${t.complexity}`)}
          </div>
        </Group>

        {/* Tech stack pills */}
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {t.techStack.slice(0, 4).map((tech) => (
            <div
              key={tech}
              style={{
                fontSize: 9,
                padding: "1px 6px",
                borderRadius: 4,
                background: isDark
                  ? "rgba(255,255,255,0.06)"
                  : "rgba(0,0,0,0.04)",
                color: isDark ? "#999" : "#555",
                border: `1px solid ${isDark ? "#222" : "#eee"}`,
              }}
            >
              {tech}
            </div>
          ))}
        </div>

        {/* Stats row */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginTop: "auto",
            paddingTop: 6,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              fontSize: 11,
              color: isDark ? "#888" : "#666",
            }}
          >
            {tx(`complexity.${t.complexity}`)}
          </div>
          {t.featured && <IconStar size={12} color="#f59e0b" fill="#f59e0b" />}
        </div>

        {/* CTA buttons */}
        <div style={{ display: "flex", gap: 4, marginTop: 2 }}>
          <UnstyledButton
            onClick={(e: React.MouseEvent) => {
              e.stopPropagation();
              onQuickBuild(t);
            }}
            style={{
              flex: 1,
              height: 32,
              borderRadius: 6,
              background: isDark ? "#4f46e5" : "#6366f1",
              color: "#fff",
              fontSize: 12,
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              transition: "all 0.15s ease",
            }}
            onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.background = isDark ? "#4338ca" : "#4f46e5";
            }}
            onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.background = isDark ? "#4f46e5" : "#6366f1";
            }}
          >
            <IconRocket size={12} />
            {tx("actions.quickBuild")}
          </UnstyledButton>
          <UnstyledButton
            onClick={(e: React.MouseEvent) => {
              e.stopPropagation();
              onUseTemplate(t);
            }}
            style={{
              flex: 1,
              height: 32,
              borderRadius: 6,
              background: isDark ? "#2563eb" : "#3b82f6",
              color: "#fff",
              fontSize: 12,
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              transition: "all 0.15s ease",
            }}
            onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.background = isDark ? "#1d4ed8" : "#2563eb";
            }}
            onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.currentTarget.style.background = isDark ? "#2563eb" : "#3b82f6";
            }}
          >
            {tx("actions.use")}
            <IconArrowRight size={12} />
          </UnstyledButton>
        </div>
      </Box>
    </div>
  );
}

// ─── Visual Category Card ────────────────────────────────────────────────

function CategoryCard({
  category,
  templates,
  isDark,
  onClick,
}: {
  category: { id: string; label: string };
  templates: TemplateDefinition[];
  isDark: boolean;
  onClick: () => void;
}) {
  const previews = templates.slice(0, 4);
  const t = useTranslations("templates");
  const locale = useLocale();
  const numberFormatter = useMemo(
    () => new Intl.NumberFormat(locale),
    [locale],
  );

  return (
    <UnstyledButton
      onClick={onClick}
      style={{
        flex: "0 0 200px",
        borderRadius: 12,
        overflow: "hidden",
        border: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
        backgroundColor: isDark ? "#111" : "#fff",
        transition: "all 0.2s ease",
        cursor: "pointer",
      }}
      onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
        e.currentTarget.style.borderColor = isDark ? "#333" : "#bbb";
        e.currentTarget.style.transform = "translateY(-2px)";
      }}
      onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
        e.currentTarget.style.borderColor = isDark ? "#1a1630" : "#e5e5e5";
        e.currentTarget.style.transform = "translateY(0)";
      }}
    >
      {/* Preview thumbnails grid */}
      <div
        aria-hidden="true"
        data-a11y-preview="true"
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 2,
          padding: 4,
          height: 100,
        }}
      >
        {previews.map((t) => {
          const P = PREVIEW_MAP[t.id];
          return (
            <div
              key={t.id}
              style={{
                borderRadius: 4,
                overflow: "hidden",
                transform: "scale(0.5)",
                transformOrigin: "top left",
                width: "200%",
                height: "200%",
              }}
            >
              {P ? (
                <P />
              ) : (
                <div style={{ height: "100%", background: previewBg }} />
              )}
            </div>
          );
        })}
      </div>
      <div style={{ padding: "8px 12px 12px" }}>
        <Text size="sm" fw={600} c={isDark ? "white" : "black"}>
          {t(`categories.${category.id}`)}
        </Text>
        <Text size="xs" c="dimmed">
          {t("counts.templates", {
            count: templates.length,
            formattedCount: numberFormatter.format(templates.length),
          })}
        </Text>
      </div>
    </UnstyledButton>
  );
}

// ─── Featured Template Card (larger) ──────────────────────────────────────

function FeaturedCard({
  template: t,
  isDark,
  onCardClick,
}: {
  template: TemplateDefinition;
  isDark: boolean;
  onCardClick: (t: TemplateDefinition) => void;
}) {
  const PreviewComponent = PREVIEW_MAP[t.id];
  const tx = useTranslations("templates");
  const copy = getTemplateCopy(t, tx);

  return (
    <div
      style={{
        flex: "0 0 380px",
        borderRadius: 14,
        overflow: "hidden",
        border: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
        backgroundColor: isDark ? "#111" : "#fff",
        transition: "all 0.25s ease",
        cursor: "pointer",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = isDark ? "#3b82f6" : "#2563eb";
        e.currentTarget.style.transform = "translateY(-4px)";
        e.currentTarget.style.boxShadow = isDark
          ? "0 12px 40px rgba(59,130,246,0.15)"
          : "0 12px 40px rgba(0,0,0,0.1)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = isDark ? "#1a1630" : "#e5e5e5";
        e.currentTarget.style.transform = "translateY(0)";
        e.currentTarget.style.boxShadow = "none";
      }}
      onClick={() => onCardClick(t)}
    >
      {/* Large preview */}
              <Box style={{ padding: 8, height: 220 }} aria-hidden="true" data-a11y-preview="true">
        {PreviewComponent ? (
          <PreviewComponent />
        ) : (
          <div
            style={{ height: "100%", background: previewBg, borderRadius: 10 }}
          />
        )}
      </Box>

      {/* Info footer */}
      <Box
        style={{
          padding: "12px 16px 16px",
          borderTop: `1px solid ${isDark ? "#1a1630" : "#eee"}`,
        }}
      >
        <Group justify="space-between" align="flex-start">
          <Stack gap={2} style={{ flex: 1 }}>
            <Group gap={6}>
              <Text
                fw={600}
                size="sm"
                c={isDark ? "white" : "black"}
                lineClamp={1}
              >
                {copy.title}
              </Text>
              {t.verified && (
      <div
        aria-hidden="true"
        style={{
                    width: 16,
                    height: 16,
                    borderRadius: "50%",
                    background: isDark ? "rgba(59,130,246,0.2)" : "#dbeafe",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <IconCheck size={10} color={isDark ? "#60a5fa" : "#2563eb"} />
                </div>
              )}
            </Group>
            <Text size="xs" c="dimmed" lineClamp={1}>
              {copy.description}
            </Text>
          </Stack>
        </Group>
        <Group gap="md" mt={8}>
          <Text size="xs" c="dimmed">
            {t.categoryLabel}
          </Text>
          <Text size="xs" c="dimmed" style={{ marginLeft: "auto" }}>
            {tx("price.free")}
          </Text>
        </Group>
      </Box>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────

type LibraryTab = "community" | "yours";

export default function TemplatesPage() {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === "dark";
  const router = useRouter();
  const t = useTranslations("templates");
  const locale = useLocale();
  const numberFormatter = useMemo(
    () => new Intl.NumberFormat(locale),
    [locale],
  );
  const { data: authSession } = useSession();
  const userId =
    authSession?.user?.id || authSession?.user?.email || getOrCreateAnonId();

  const [activeTab, setActiveTab] = useState<LibraryTab>("community");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [complexityFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<"popular" | "newest">("popular");

  // Quick-preview modal state
  const [modalOpened, { open: openModal, close: closeModal }] =
    useDisclosure(false);
  const [selectedTemplate, setSelectedTemplate] =
    useState<TemplateDefinition | null>(null);

  // User's own templates from Convex (projects marked as isTemplate)
  const userProjects = useQuery(
    api.projects.listByUser,
    authSession ? { userId } : "skip",
  );
  const userTemplates = useMemo(
    () => (userProjects ?? []).filter((p) => p.isTemplate),
    [userProjects],
  );

  const handleCardClick = useCallback(
    (template: TemplateDefinition) => {
      setSelectedTemplate(template);
      openModal();
    },
    [openModal],
  );

  // Build the template prompt string for a given template
  const buildTemplatePrompt = useCallback(
    (template: TemplateDefinition) => {
      const copy = getTemplateCopy(template, t);
      return [
        `Build a ${copy.title} project.`,
        "",
        `Description: ${copy.description}`,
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
    },
    [t],
  );

  // Handle "Use Template" — creates a new workspace session with a template prompt
  const handleUseTemplate = useCallback(
    (template: TemplateDefinition) => {
      const newSessionId = crypto.randomUUID();
      const templatePrompt = buildTemplatePrompt(template);
      const copy = getTemplateCopy(template, t);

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
    },
    [router, buildTemplatePrompt, t],
  );

  // Handle "Quick Build" — skips review, auto-submits in workspace
  const handleQuickBuild = useCallback(
    (template: TemplateDefinition) => {
      const newSessionId = crypto.randomUUID();
      const templatePrompt = buildTemplatePrompt(template);
      const copy = getTemplateCopy(template, t);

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
    },
    [router, buildTemplatePrompt, t],
  );

  const filtered = useMemo(() => {
    let result = TEMPLATES;

    if (selectedCategory !== "all") {
      result = result.filter((t) => t.category === selectedCategory);
    }

    if (search) {
      const q = search.toLowerCase();
      result = result.filter((template) => {
        const copy = getTemplateCopy(template, t);
        return (
          template.title.toLowerCase().includes(q) ||
          template.description.toLowerCase().includes(q) ||
          copy.title.toLowerCase().includes(q) ||
          copy.description.toLowerCase().includes(q) ||
          template.techStack.some((s) => s.toLowerCase().includes(q)) ||
          template.categoryLabel.toLowerCase().includes(q) ||
          copy.categoryLabel.toLowerCase().includes(q)
        );
      });
    }

    if (complexityFilter) {
      result = result.filter((t) => t.complexity === complexityFilter);
    }

    if (sortBy === "popular") {
      result = [...result].sort((a, b) => b.curatedRank - a.curatedRank);
    }

    return result;
  }, [selectedCategory, search, complexityFilter, sortBy, t]);

  const featuredTemplates = TEMPLATES.filter((t) => t.featured);

  // Group templates by category for visual category cards
  const categoryGroups = useMemo(
    () =>
      CATEGORIES.filter((c) => c.id !== "all")
        .map((cat) => ({
          category: cat,
          templates: TEMPLATES.filter((t) => t.category === cat.id),
        }))
        .filter((g) => g.templates.length > 0),
    [],
  );

  return (
    <>
      <Box
        style={{
          minHeight: "100vh",
          backgroundColor: isDark ? "#060010" : "#eef0f4",
        }}
      >
        {/* Tab bar */}
        <Box
          style={{
            borderBottom: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
            backgroundColor: isDark ? "#0c0816" : "#fff",
          }}
        >
          <Container size="xl">
            <Group gap={0} style={{ height: 44 }}>
              {(["community", "yours"] as const).map((tab) => (
                <UnstyledButton
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  style={{
                    padding: "0 16px",
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    fontSize: 13,
                    fontWeight: activeTab === tab ? 600 : 400,
                    color:
                      activeTab === tab
                        ? isDark
                          ? "#fff"
                          : "#000"
                        : isDark
                          ? "#888"
                          : "#666",
                    borderBottom:
                      activeTab === tab
                        ? `2px solid ${isDark ? "#3b82f6" : "#2563eb"}`
                        : "2px solid transparent",
                    transition: "all 0.15s ease",
                  }}
                >
                  {tab === "community" ? t("tabs.community") : t("tabs.yours")}
                </UnstyledButton>
              ))}
            </Group>
          </Container>
        </Box>

        {activeTab === "community" ? (
          <Container size="xl" py="xl">
            <Stack gap="xl">
              {/* Hero */}
              <Stack align="center" gap={8} py="lg">
                <Title
                  order={1}
                  fw={800}
                  ta="center"
                  c={isDark ? "white" : "black"}
                  style={{ fontSize: 36 }}
                >
                  {t("hero.title")}
                </Title>
                <Text size="md" c="dimmed" ta="center" maw={500}>
                  {t("hero.subtitle")}
                </Text>
                <TextInput
                  placeholder={t("search.placeholder")}
                  leftSection={<IconSearch size={16} />}
                  value={search}
                  onChange={(e) => setSearch(e.currentTarget.value)}
                  size="md"
                  w={{ base: "100%", sm: 480 }}
                  mt="sm"
                  styles={{
                    input: {
                      backgroundColor: isDark ? "#111" : "#fff",
                      borderColor: isDark ? "#2a2a2a" : "#ddd",
                      borderRadius: 10,
                      height: 44,
                    },
                  }}
                />
              </Stack>

              {/* Categories — visual cards */}
              {!search && selectedCategory === "all" && !complexityFilter && (
                <Stack gap={8}>
                  <Group justify="space-between" align="center">
                    <Text
                      size="xs"
                      fw={600}
                      c="dimmed"
                      tt="uppercase"
                      lts={0.5}
                    >
                      {t("sections.categories")}
                    </Text>
                    <UnstyledButton
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 12,
                        color: isDark ? "#888" : "#666",
                      }}
                    >
                      {t("actions.browseAll")} <IconChevronRight size={12} />
                    </UnstyledButton>
                  </Group>
                  <ScrollArea type="hover" scrollbarSize={4} viewportProps={{ tabIndex: 0, "aria-label": t("sections.categories") }}>
                    <div style={{ display: "flex", gap: 12, paddingBottom: 4 }}>
                      {categoryGroups.map(({ category, templates }) => (
                        <CategoryCard
                          key={category.id}
                          category={category}
                          templates={templates}
                          isDark={isDark}
                          onClick={() => setSelectedCategory(category.id)}
                        />
                      ))}
                    </div>
                  </ScrollArea>
                </Stack>
              )}

              {/* Featured Templates — larger cards */}
              {!search && selectedCategory === "all" && !complexityFilter && (
                <Stack gap={8}>
                  <Text size="xs" fw={600} c="dimmed" tt="uppercase" lts={0.5}>
                    {t("sections.featured")}
                  </Text>
                  <ScrollArea type="hover" scrollbarSize={4} viewportProps={{ tabIndex: 0, "aria-label": t("sections.featured") }}>
                    <div style={{ display: "flex", gap: 16, paddingBottom: 4 }}>
                      {featuredTemplates.map((t) => (
                        <FeaturedCard
                          key={t.id}
                          template={t}
                          isDark={isDark}
                          onCardClick={handleCardClick}
                        />
                      ))}
                    </div>
                  </ScrollArea>
                </Stack>
              )}

              {/* Filter row — category pills + complexity + sort */}
              <Group gap={8} align="center">
                <ScrollArea type="hover" scrollbarSize={4} style={{ flex: 1 }} viewportProps={{ tabIndex: 0, "aria-label": t("sections.categories") }}>
                  <div style={{ display: "flex", gap: 6, paddingBottom: 2 }}>
                    {CATEGORIES.map((cat) => (
                      <UnstyledButton
                        key={cat.id}
                        onClick={() => setSelectedCategory(cat.id)}
                        style={{
                          padding: "5px 14px",
                          borderRadius: 20,
                          fontSize: 12,
                          fontWeight: 500,
                          whiteSpace: "nowrap",
                          transition: "all 0.15s ease",
                          backgroundColor:
                            selectedCategory === cat.id
                              ? isDark
                                ? "#1a1a1a"
                                : "#111"
                              : "transparent",
                          color:
                            selectedCategory === cat.id
                              ? "#fff"
                              : isDark
                                ? "#888"
                                : "#666",
                          border: `1px solid ${
                            selectedCategory === cat.id
                              ? isDark
                                ? "#333"
                                : "#111"
                              : isDark
                                ? "#222"
                                : "#ddd"
                          }`,
                        }}
                      >
                        {t(`categories.${cat.id}`)}
                      </UnstyledButton>
                    ))}
                  </div>
                </ScrollArea>

                {/* Sort */}
                <div
                  style={{
                    display: "flex",
                    gap: 0,
                    borderRadius: 6,
                    overflow: "hidden",
                    border: `1px solid ${isDark ? "#222" : "#ddd"}`,
                    flexShrink: 0,
                  }}
                >
                  {(["popular", "newest"] as const).map((s) => (
                    <UnstyledButton
                      key={s}
                      onClick={() => setSortBy(s)}
                      style={{
                        padding: "4px 10px",
                        fontSize: 11,
                        fontWeight: sortBy === s ? 600 : 400,
                        background:
                          sortBy === s
                            ? isDark
                              ? "#1a1a1a"
                              : "#f0f0f0"
                            : "transparent",
                        color:
                          sortBy === s
                            ? isDark
                              ? "#fff"
                              : "#000"
                            : isDark
                              ? "#555"
                              : "#999",
                        transition: "all 0.15s ease",
                      }}
                    >
                      {s === "popular" ? t("sort.trending") : t("sort.newest")}
                    </UnstyledButton>
                  ))}
                </div>
              </Group>

              {/* Template grid */}
              <Stack gap={8}>
                <Group justify="space-between" align="center">
                  <Text size="xs" fw={600} c="dimmed" tt="uppercase" lts={0.5}>
                    {selectedCategory === "all"
                      ? t("sections.allTemplates")
                      : t(`categories.${selectedCategory}`)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t("counts.templates", {
                      count: filtered.length,
                      formattedCount: numberFormatter.format(filtered.length),
                    })}
                  </Text>
                </Group>

                {filtered.length === 0 ? (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: "48px 16px",
                      borderRadius: 12,
                      border: `1px dashed ${isDark ? "#2a2a2a" : "#ddd"}`,
                      background: isDark
                        ? "rgba(255,255,255,0.02)"
                        : "rgba(0,0,0,0.01)",
                    }}
                  >
                    <Text size="sm" c="dimmed" ta="center">
                      {t("empty.filtered")}
                    </Text>
                  </div>
                ) : (
                  <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="lg">
                    {filtered.map((t) => (
                      <TemplateCard
                        key={t.id}
                        template={t}
                        isDark={isDark}
                        onUseTemplate={handleUseTemplate}
                        onQuickBuild={handleQuickBuild}
                        onCardClick={handleCardClick}
                      />
                    ))}
                  </SimpleGrid>
                )}
              </Stack>
            </Stack>
          </Container>
        ) : (
          /* Your Templates tab */
          <Container size="xl" py="xl">
            <Stack gap="xl">
              <Stack gap={4}>
                <Title order={2} fw={700} c={isDark ? "white" : "black"}>
                  {t("yourTemplates.title")}
                </Title>
                <Text size="sm" c="dimmed">
                  {t("yourTemplates.subtitle")}
                </Text>
              </Stack>

              {!authSession ? (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "64px 16px",
                    borderRadius: 12,
                    border: `1px dashed ${isDark ? "#2a2a2a" : "#ddd"}`,
                    background: isDark
                      ? "rgba(255,255,255,0.02)"
                      : "rgba(0,0,0,0.01)",
                  }}
                >
                  <Text size="sm" c="dimmed" ta="center" mb="md">
                    {t("yourTemplates.signInDescription")}
                  </Text>
                  <Button
                    variant="light"
                    color="blue"
                    onClick={() => router.push("/workspace")}
                  >
                    {t("actions.getStarted")}
                  </Button>
                </div>
              ) : userTemplates.length === 0 ? (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "64px 16px",
                    borderRadius: 12,
                    border: `1px dashed ${isDark ? "#2a2a2a" : "#ddd"}`,
                    background: isDark
                      ? "rgba(255,255,255,0.02)"
                      : "rgba(0,0,0,0.01)",
                  }}
                >
                  <IconTemplate
                    size={32}
                    style={{ opacity: 0.3, marginBottom: 12 }}
                  />
                  <Text size="sm" c="dimmed" ta="center" mb={4}>
                    {t("yourTemplates.emptyTitle")}
                  </Text>
                  <Text size="xs" c="dimmed" ta="center" mb="md">
                    {t("yourTemplates.emptyDescription")}
                  </Text>
                  <Button
                    variant="light"
                    color="blue"
                    leftSection={<IconPlus size={14} />}
                    onClick={() => router.push("/workspace")}
                  >
                    {t("actions.createProject")}
                  </Button>
                </div>
              ) : (
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="lg">
                  {userTemplates.map((proj) => (
                    <div
                      key={proj.projectId}
                      style={{
                        borderRadius: 12,
                        overflow: "hidden",
                        border: `1px solid ${isDark ? "#1a1630" : "#e5e5e5"}`,
                        backgroundColor: isDark ? "#111" : "#fff",
                        transition: "all 0.2s ease",
                        cursor: "pointer",
                      }}
                      onClick={() => router.push(`/workspace/${proj.uuid}`)}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor = isDark
                          ? "rgba(59,130,246,0.3)"
                          : "rgba(59,130,246,0.25)";
                        e.currentTarget.style.transform = "translateY(-4px)";
                        e.currentTarget.style.boxShadow = isDark
                          ? "0 12px 32px rgba(0,0,0,0.4), 0 0 0 1px rgba(59,130,246,0.1)"
                          : "0 12px 32px rgba(0,0,0,0.08), 0 0 0 1px rgba(59,130,246,0.08)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = isDark
                          ? "#1a1630"
                          : "#e5e5e5";
                        e.currentTarget.style.transform = "translateY(0)";
                        e.currentTarget.style.boxShadow = "";
                      }}
                    >
                      {/* Placeholder preview */}
                      <div
                        style={{
                          height: 160,
                          background: isDark ? "#0d1117" : "#eef0f4",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <IconTemplate size={32} style={{ opacity: 0.15 }} />
                      </div>
                      <Box
                        style={{
                          padding: "12px 16px",
                          borderTop: `1px solid ${isDark ? "#1a1630" : "#eee"}`,
                        }}
                      >
                        <Text
                          fw={600}
                          size="sm"
                          c={isDark ? "white" : "black"}
                          lineClamp={1}
                        >
                          {proj.name || proj.slug || t("untitled")}
                        </Text>
                        {proj.templateDescription && (
                          <Text size="xs" c="dimmed" lineClamp={2} mt={4}>
                            {proj.templateDescription}
                          </Text>
                        )}
                        <Group gap="md" mt={8}>
                          <Badge size="xs" variant="light" color="blue">
                            {proj.visibility}
                          </Badge>
                          {(proj.forkCount ?? 0) > 0 && (
                            <Group gap={4}>
                              <IconGitFork size={12} style={{ opacity: 0.5 }} />
                              <Text size="xs" c="dimmed">
                                {t("counts.forks", {
                                  count: proj.forkCount ?? 0,
                                  formattedCount: numberFormatter.format(
                                    proj.forkCount ?? 0,
                                  ),
                                })}
                              </Text>
                            </Group>
                          )}
                          <Text
                            size="xs"
                            c="dimmed"
                            style={{ marginLeft: "auto" }}
                          >
                            {new Date(proj.updatedAt).toLocaleDateString(
                              locale,
                            )}
                          </Text>
                        </Group>
                      </Box>
                    </div>
                  ))}
                </SimpleGrid>
              )}
            </Stack>
          </Container>
        )}
      </Box>

      {/* Quick-Preview Modal */}
      <Modal
        opened={modalOpened}
        onClose={closeModal}
        size="lg"
        centered
        radius="lg"
        padding={0}
        withCloseButton={false}
        overlayProps={{ backgroundOpacity: 0.5, blur: 4 }}
        styles={{
          content: {
            backgroundColor: isDark ? "#0c0816" : "#fff",
            border: `1px solid ${isDark ? "#222" : "#e5e5e5"}`,
            overflow: "hidden",
          },
        }}
      >
        {selectedTemplate &&
          (() => {
            const PreviewComponent = PREVIEW_MAP[selectedTemplate.id];
            const catColor = CATEGORY_COLORS[selectedTemplate.category];
            const compMeta = COMPLEXITY_META[selectedTemplate.complexity];
            const copy = getTemplateCopy(selectedTemplate, t);
            const author = getTemplateAuthor(selectedTemplate, t);

            return (
              <Box>
                {/* Close button */}
                <UnstyledButton
                  onClick={closeModal}
                  style={{
                    position: "absolute",
                    top: 12,
                    right: 12,
                    zIndex: 10,
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: isDark
                      ? "rgba(255,255,255,0.08)"
                      : "rgba(0,0,0,0.12)",
                    transition: "background 0.15s ease",
                  }}
                  onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                    e.currentTarget.style.background = isDark
                      ? "rgba(255,255,255,0.15)"
                      : "rgba(0,0,0,0.1)";
                  }}
                  onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                    e.currentTarget.style.background = isDark
                      ? "rgba(255,255,255,0.08)"
                      : "rgba(0,0,0,0.12)";
                  }}
                >
                  <IconX size={14} color={isDark ? "#aaa" : "#666"} />
                </UnstyledButton>

                {/* Enlarged preview */}
                <Box
                  style={{
                    padding: 12,
                    borderBottom: `1px solid ${isDark ? "#1a1a1a" : "#eee"}`,
                  }}
                >
                  {PreviewComponent ? (
                    <Box style={{ borderRadius: 10, overflow: "hidden" }}>
                      <PreviewComponent />
                    </Box>
                  ) : (
                    <div
                      style={{
                        height: 200,
                        background: previewBg,
                        borderRadius: 10,
                      }}
                    />
                  )}
                </Box>

                {/* Template info */}
                <Box style={{ padding: "20px 24px" }}>
                  <Group justify="space-between" align="flex-start" mb={12}>
                    <Stack gap={4} style={{ flex: 1 }}>
                      <Group gap={8}>
                        <Text size="lg" fw={700} c={isDark ? "white" : "black"}>
                          {copy.title}
                        </Text>
                        {selectedTemplate.verified && (
                          <Badge
                            size="xs"
                            variant="light"
                            color="blue"
                            leftSection={<IconCheck size={8} />}
                          >
                            {t("badges.verified")}
                          </Badge>
                        )}
                      </Group>
                      <Text size="sm" c="dimmed">
                        {copy.description}
                      </Text>
                    </Stack>
                  </Group>

                  {/* Metadata row */}
                  <Group gap="md" mb={16}>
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
                        {t(`categories.${selectedTemplate.category}`)}
                      </Badge>
                    )}
                    {compMeta && (
                      <Group gap={4}>
                        <div
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: "50%",
                            background: compMeta.dot,
                          }}
                        />
                        <Text size="xs" c="dimmed">
                          {t(`complexity.${selectedTemplate.complexity}`)}
                        </Text>
                      </Group>
                    )}
                    <Group gap={4}>
                      <IconUser size={12} style={{ opacity: 0.5 }} />
                      <Text size="xs" c="dimmed">
                        {author}
                      </Text>
                    </Group>
                    <Group gap={4}>
                      <IconFile size={12} style={{ opacity: 0.5 }} />
                      <Text size="xs" c="dimmed">
                        {selectedTemplate.fileManifest?.length
                          ? t("counts.files", {
                              count: selectedTemplate.fileManifest.length,
                              formattedCount: numberFormatter.format(
                                selectedTemplate.fileManifest.length,
                              ),
                            })
                          : "—"}
                      </Text>
                    </Group>
                  </Group>

                  {/* Features */}
                  <Text size="xs" fw={600} c={isDark ? "#ccc" : "#333"} mb={8}>
                    {t("sections.keyFeatures")}
                  </Text>
                  <SimpleGrid cols={2} spacing={4} mb={16}>
                    {copy.features.map((f, i) => (
                      <Group key={i} gap={6} wrap="nowrap">
                        <IconCheck size={10} color="#3b82f6" />
                        <Text size="xs" c="dimmed">
                          {f}
                        </Text>
                      </Group>
                    ))}
                  </SimpleGrid>

                  {/* Tech stack */}
                  <Group gap={6} mb={20}>
                    {selectedTemplate.techStack.map((tech) => (
                      <Badge
                        key={tech}
                        size="xs"
                        variant="outline"
                        color="gray"
                      >
                        {tech}
                      </Badge>
                    ))}
                  </Group>

                  {/* Action buttons */}
                  <Group gap="sm">
                    <Button
                      variant="filled"
                      color="indigo"
                      leftSection={<IconRocket size={16} />}
                      onClick={() => {
                        closeModal();
                        handleQuickBuild(selectedTemplate);
                      }}
                      style={{ flex: 1 }}
                      styles={{ root: { fontWeight: 600 } }}
                    >
                      {t("actions.quickBuild")}
                    </Button>
                    <Button
                      variant="gradient"
                      gradient={{ from: "blue", to: "cyan" }}
                      leftSection={<IconArrowRight size={16} />}
                      onClick={() => {
                        closeModal();
                        handleUseTemplate(selectedTemplate);
                      }}
                      style={{ flex: 1 }}
                    >
                      {t("actions.useTemplate")}
                    </Button>
                    <Button
                      variant="light"
                      color="gray"
                      leftSection={<IconEye size={16} />}
                      onClick={() => {
                        closeModal();
                        router.push(`/templates/${selectedTemplate.slug}`);
                      }}
                      style={{ flex: 1 }}
                    >
                      {t("actions.viewDetails")}
                    </Button>
                  </Group>
                </Box>
              </Box>
            );
          })()}
      </Modal>
    </>
  );
}
