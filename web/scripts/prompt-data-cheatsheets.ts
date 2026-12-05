/**
 * Vanilla single-page reference / cheatsheet templates — Group 6
 * task 6.5 (scaffold rebalance — vanilla side).
 *
 * After Group 4 + the svelte-widget rebalance landed, vanilla was
 * stuck at ~17.8% (target 30%). The library's vanilla scaffold is
 * specifically meant for "single-page utilities, simple landing
 * pages, copy-to-clipboard tools" per the plan's Scaffold Selection
 * table. This file exclusively targets those static-page workloads:
 * cheatsheets, workflow guides, comparison tables, glossaries, FAQs,
 * tutorial walkthroughs, decision trees, and printable reference cards.
 *
 * No reactivity required, no router, no SSR — every output is a
 * single content-rich HTML page that ships with one copy-to-clipboard
 * snippet on every code block.
 *
 * Cross-product: 100 topics × 12 design shapes × 10 layout variants =
 * 12,000 vanilla-default unique prompts.
 */

import type { ScaffoldId } from "../lib/promptTagCatalog";

// ─── Types ───────────────────────────────────────────────────────

export interface CheatsheetTopic {
  /** Subject of the reference page; goes verbatim into titles. */
  name: string;
  /** Sub-category — e.g. `cheatsheet`, `workflow`, `glossary`. Becomes a tag. */
  category: string;
  /** Cross-tags to share floor counts with existing families
   *  (`content`, `developer-tools`, `tool`, `utility`). */
  tags: string[];
}

export interface CheatsheetShape {
  id: string;     // kebab-case; secondary tag
  label: string;  // Title-Case; appears in title parenthetical
  /** Visual treatment description — injected into the prompt's
   *  "Design" line to keep prose unique across shapes. */
  design: string;
}

export interface CheatsheetLayout {
  id: string;
  label: string;
  /** A structural choice (single column, two-column, table-first, etc.)
   *  baked into the rendered prompt's feature list. */
  emphasis: string;
}

export interface CheatsheetEntry {
  name: string;
  topic: CheatsheetTopic;
  shape: CheatsheetShape;
  layout: CheatsheetLayout;
  scaffold: ScaffoldId;
  tags: string[];
}

// ─── Topics (100) ────────────────────────────────────────────────
//
// Mix is intentionally broad — developer cheatsheets sit alongside
// life-admin / hobby / workflow guides so the rendered gallery isn't
// just-for-developers. Cross-tags map to existing family leaves
// (`content`, `developer-tools`, `blog`, `tool`, `utility`) so the
// expansion shores up advisory-leaf counts at the same time.

export const CHEATSHEET_TOPICS: CheatsheetTopic[] = [
  // Developer cheatsheets (25)
  { name: "CSS Selectors Cheatsheet",       category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Flexbox Cheatsheet",             category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "CSS Grid Cheatsheet",            category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Tailwind Utilities Cheatsheet",  category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Git Commands Cheatsheet",        category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Git Rebase Cheatsheet",          category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Vim Modal Cheatsheet",           category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Bash Scripting Cheatsheet",      category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Regex Pattern Cheatsheet",       category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Markdown Syntax Cheatsheet",     category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "JSON Schema Cheatsheet",         category: "cheatsheet", tags: ["content", "developer-tools", "api", "tool"] },
  { name: "OpenAPI Spec Cheatsheet",        category: "cheatsheet", tags: ["content", "developer-tools", "api", "tool"] },
  { name: "GraphQL Query Cheatsheet",       category: "cheatsheet", tags: ["content", "developer-tools", "api", "tool"] },
  { name: "PostgreSQL Queries Cheatsheet",  category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "SQL Joins Cheatsheet",           category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Docker Commands Cheatsheet",     category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Kubernetes kubectl Cheatsheet",  category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "TypeScript Generics Cheatsheet", category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "React Hooks Cheatsheet",         category: "cheatsheet", tags: ["content", "developer-tools", "components", "tool"] },
  { name: "Svelte 5 Runes Cheatsheet",      category: "cheatsheet", tags: ["content", "developer-tools", "components", "tool"] },
  { name: "Next.js App Router Cheatsheet",  category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "PromQL Cheatsheet",              category: "cheatsheet", tags: ["content", "developer-tools", "monitoring", "tool"] },
  { name: "AWS CLI Cheatsheet",             category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Terraform HCL Cheatsheet",       category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },
  { name: "Linux Permissions Cheatsheet",   category: "cheatsheet", tags: ["content", "developer-tools", "tool"] },

  // Workflow / runbook guides (15)
  { name: "Production Incident Runbook",       category: "workflow", tags: ["content", "developer-tools", "monitoring", "tool"] },
  { name: "Customer Onboarding Workflow",      category: "workflow", tags: ["content", "tool"] },
  { name: "Code Review Workflow",              category: "workflow", tags: ["content", "developer-tools", "tool"] },
  { name: "Release Process Walkthrough",       category: "workflow", tags: ["content", "developer-tools", "tool"] },
  { name: "Hotfix Deployment Walkthrough",     category: "workflow", tags: ["content", "developer-tools", "tool"] },
  { name: "Database Migration Walkthrough",    category: "workflow", tags: ["content", "developer-tools", "tool"] },
  { name: "On-Call Handover Checklist",        category: "workflow", tags: ["content", "developer-tools", "monitoring", "tool"] },
  { name: "Vendor Procurement Workflow",       category: "workflow", tags: ["content", "tool"] },
  { name: "Data Privacy Request Workflow",     category: "workflow", tags: ["content", "tool"] },
  { name: "Performance Review Process",        category: "workflow", tags: ["content", "tool"] },
  { name: "New Hire Onboarding Walkthrough",   category: "workflow", tags: ["content", "tool"] },
  { name: "Security Disclosure Workflow",      category: "workflow", tags: ["content", "developer-tools", "tool"] },
  { name: "Penetration Test Workflow",         category: "workflow", tags: ["content", "developer-tools", "tool"] },
  { name: "Backup Restore Walkthrough",        category: "workflow", tags: ["content", "developer-tools", "tool"] },
  { name: "Disaster Recovery Walkthrough",     category: "workflow", tags: ["content", "developer-tools", "monitoring", "tool"] },

  // Comparison / decision pages (10)
  { name: "PostgreSQL vs MySQL Comparison",   category: "comparison", tags: ["content", "developer-tools", "tool"] },
  { name: "REST vs GraphQL Comparison",       category: "comparison", tags: ["content", "developer-tools", "api", "tool"] },
  { name: "Monorepo vs Polyrepo Decision",    category: "comparison", tags: ["content", "developer-tools", "tool"] },
  { name: "Server vs Edge Render Decision",   category: "comparison", tags: ["content", "developer-tools", "tool"] },
  { name: "OAuth vs Magic Link Decision",     category: "comparison", tags: ["content", "developer-tools", "tool"] },
  { name: "Pricing Tier Comparison Page",     category: "comparison", tags: ["content", "marketing", "tool"] },
  { name: "Plan-A vs Plan-B Pros and Cons",   category: "comparison", tags: ["content", "marketing", "tool"] },
  { name: "Buy vs Build Decision Tree",       category: "comparison", tags: ["content", "tool"] },
  { name: "Lease vs Buy Calculator Page",     category: "comparison", tags: ["content", "tool", "calculator"] },
  { name: "Renting vs Owning Walkthrough",    category: "comparison", tags: ["content", "tool"] },

  // Glossaries / vocab (10)
  { name: "Web3 Glossary",                category: "glossary", tags: ["content", "developer-tools", "crypto", "tool"] },
  { name: "Machine Learning Glossary",    category: "glossary", tags: ["content", "developer-tools", "tool"] },
  { name: "Cybersecurity Glossary",       category: "glossary", tags: ["content", "developer-tools", "tool"] },
  { name: "Accessibility (a11y) Glossary", category: "glossary", tags: ["content", "developer-tools", "tool"] },
  { name: "Marketing Acronyms Glossary",  category: "glossary", tags: ["content", "marketing", "tool"] },
  { name: "Finance Terms Glossary",       category: "glossary", tags: ["content", "tool"] },
  { name: "Photography Terms Glossary",   category: "glossary", tags: ["content", "tool"] },
  { name: "Climbing Terms Glossary",      category: "glossary", tags: ["content", "tool"] },
  { name: "Running Terms Glossary",       category: "glossary", tags: ["content", "tool"] },
  { name: "Yoga Terms Glossary",          category: "glossary", tags: ["content", "tool"] },

  // FAQ pages (10)
  { name: "Privacy Policy FAQ",     category: "faq", tags: ["content", "tool"] },
  { name: "Refund Policy FAQ",      category: "faq", tags: ["content", "tool"] },
  { name: "Shipping Policy FAQ",    category: "faq", tags: ["content", "e-commerce", "tool"] },
  { name: "Crypto Tax FAQ",         category: "faq", tags: ["content", "crypto", "tool"] },
  { name: "Saving for Retirement FAQ", category: "faq", tags: ["content", "tool"] },
  { name: "Mortgage Application FAQ", category: "faq", tags: ["content", "tool"] },
  { name: "Health Insurance FAQ",   category: "faq", tags: ["content", "tool"] },
  { name: "Visa Application FAQ",   category: "faq", tags: ["content", "tool"] },
  { name: "Adopting a Dog FAQ",     category: "faq", tags: ["content", "tool"] },
  { name: "First Apartment FAQ",    category: "faq", tags: ["content", "tool"] },

  // Tutorial / walkthrough pages (15)
  { name: "Setting Up SSH Keys Walkthrough",      category: "tutorial", tags: ["content", "developer-tools", "tool"] },
  { name: "Self-Hosting a Domain Walkthrough",    category: "tutorial", tags: ["content", "developer-tools", "tool"] },
  { name: "Deploying to Vercel Walkthrough",      category: "tutorial", tags: ["content", "developer-tools", "tool"] },
  { name: "Migrating to Postgres Walkthrough",    category: "tutorial", tags: ["content", "developer-tools", "tool"] },
  { name: "Cold Brewing Coffee Walkthrough",      category: "tutorial", tags: ["content", "tool"] },
  { name: "Sourdough Starter Walkthrough",        category: "tutorial", tags: ["content", "tool"] },
  { name: "Composting at Home Walkthrough",       category: "tutorial", tags: ["content", "tool"] },
  { name: "Beginner Knitting Walkthrough",        category: "tutorial", tags: ["content", "tool"] },
  { name: "Beginner Watercolor Walkthrough",      category: "tutorial", tags: ["content", "tool"] },
  { name: "Beginner Calligraphy Walkthrough",     category: "tutorial", tags: ["content", "tool"] },
  { name: "Public Speaking Prep Walkthrough",     category: "tutorial", tags: ["content", "tool"] },
  { name: "Negotiating a Raise Walkthrough",      category: "tutorial", tags: ["content", "tool"] },
  { name: "Filing US Taxes Walkthrough",          category: "tutorial", tags: ["content", "tool"] },
  { name: "Investing First Dollar Walkthrough",   category: "tutorial", tags: ["content", "tool"] },
  { name: "Setting Up a Will Walkthrough",        category: "tutorial", tags: ["content", "tool"] },

  // Reference cards / printable (15)
  { name: "Keyboard Shortcuts Reference Card", category: "reference", tags: ["content", "developer-tools", "tool"] },
  { name: "HTTP Status Codes Reference Card",  category: "reference", tags: ["content", "developer-tools", "api", "tool"] },
  { name: "Unicode Symbol Reference Card",     category: "reference", tags: ["content", "developer-tools", "tool"] },
  { name: "ANSI Color Codes Reference Card",   category: "reference", tags: ["content", "developer-tools", "tool"] },
  { name: "ASCII Table Reference Card",        category: "reference", tags: ["content", "developer-tools", "tool"] },
  { name: "Time Zone Reference Card",          category: "reference", tags: ["content", "tool"] },
  { name: "Country Code Reference Card",       category: "reference", tags: ["content", "tool"] },
  { name: "Phonetic Alphabet Reference Card",  category: "reference", tags: ["content", "tool"] },
  { name: "Cooking Conversion Reference Card", category: "reference", tags: ["content", "tool"] },
  { name: "Yoga Pose Reference Card",          category: "reference", tags: ["content", "tool"] },
  { name: "Wine Pairing Reference Card",       category: "reference", tags: ["content", "tool"] },
  { name: "Knot Tying Reference Card",         category: "reference", tags: ["content", "tool"] },
  { name: "Chess Opening Reference Card",      category: "reference", tags: ["content", "tool", "game"] },
  { name: "Poker Hands Reference Card",        category: "reference", tags: ["content", "tool", "game"] },
  { name: "Bird Identification Reference Card", category: "reference", tags: ["content", "tool"] },
];

// ─── Design shapes (12) ──────────────────────────────────────────

export const CHEATSHEET_SHAPES: CheatsheetShape[] = [
  {
    id: "minimal-doc",
    label: "Minimal Doc",
    design:
      "Generous whitespace, single readable column, system font stack. The page reads like a technical doc — no decoration, just type and code blocks.",
  },
  {
    id: "neon-terminal",
    label: "Neon Terminal",
    design:
      "Dark canvas with neon-green monospace text and faint scanline overlay. Code blocks render with a faint gradient border and a copy button always visible.",
  },
  {
    id: "editorial",
    label: "Editorial",
    design:
      "Magazine-style layout with a serif headline, drop cap on the first paragraph, and a quote-style highlight rail to the left of every key callout.",
  },
  {
    id: "card-grid",
    label: "Card Grid",
    design:
      "Each entry is its own bordered card laid out in a responsive grid. Cards have a top tag, a body, and a copyable code block. Sticky filter at the top.",
  },
  {
    id: "sidebar-toc",
    label: "Sidebar TOC",
    design:
      "Two-column layout with a sticky table of contents on the left and the body on the right. The active TOC item highlights as the reader scrolls.",
  },
  {
    id: "dense-print",
    label: "Dense Print",
    design:
      "Single-page printable layout sized for letter / A4. Tight gutters, small caps for section headers, and a print stylesheet that drops chrome and links.",
  },
  {
    id: "table-first",
    label: "Table First",
    design:
      "Hero table that holds the bulk of the content, then short prose below. Header row pins to the top on scroll; cells are sortable and filterable in place.",
  },
  {
    id: "playful-pastel",
    label: "Playful Pastel",
    design:
      "Soft pastel surface palette with rounded cards, doodle-style icons, and gentle micro-illustrations. Targets the casual / hobby topics in this set.",
  },
  {
    id: "brutalist-grid",
    label: "Brutalist Grid",
    design:
      "Sharp 1-pixel borders, oversized display headlines, asymmetric grid. Heavy use of mono type for code, sans-serif for body, and a single high-contrast accent.",
  },
  {
    id: "luxury-print",
    label: "Luxury Print",
    design:
      "Deep-navy surface with brushed-gold accents, ornamental rules between sections, and a serif body face. Reads like a premium printed reference card.",
  },
  {
    id: "academic",
    label: "Academic",
    design:
      "Two-column journal layout with numbered sections, footnote-style citations on every claim, and a compact reference list at the bottom.",
  },
  {
    id: "sticker-pack",
    label: "Sticker Pack",
    design:
      "Each entry is a die-cut sticker-shaped card with a large icon and a short label. Hover lifts the sticker; click flips it to reveal the long-form explanation.",
  },
];

// ─── Layout variants (10) ────────────────────────────────────────

export const CHEATSHEET_LAYOUTS: CheatsheetLayout[] = [
  {
    id: "single-column",
    label: "Single Column",
    emphasis:
      "Single readable column, ~640-720px wide, with code blocks breaking out to full width. The reader scrolls top-to-bottom; no second pane.",
  },
  {
    id: "two-column",
    label: "Two Column",
    emphasis:
      "Two columns of equal width on desktop; stacked on mobile. Each entry sits in one column at a time so it's never split mid-card.",
  },
  {
    id: "three-column",
    label: "Three Column",
    emphasis:
      "Three columns on desktop, two on tablet, one on mobile. Best for scannable bite-sized entries (≤4 lines each).",
  },
  {
    id: "with-search",
    label: "With Live Search",
    emphasis:
      "Sticky search bar at the top filters entries client-side as the user types. Empty-result state shows the cleared query and an `Add this entry` CTA.",
  },
  {
    id: "with-tabs",
    label: "With Section Tabs",
    emphasis:
      "Top-of-page tab strip switches between major sections without scrolling. The active tab is reflected in the URL hash so deep links work.",
  },
  {
    id: "with-toc-sidebar",
    label: "With TOC Sidebar",
    emphasis:
      "Left-rail table of contents auto-generates from headings; the active heading highlights on scroll. TOC collapses into a hamburger on mobile.",
  },
  {
    id: "printable",
    label: "Printable",
    emphasis:
      "Print stylesheet ensures the page fits on one or two letter / A4 pages. Page-break hints prevent splitting an entry across pages.",
  },
  {
    id: "with-quick-links",
    label: "With Quick Links",
    emphasis:
      "Hero strip at the top exposes 5-6 quick-link buttons that jump to the most-asked sections. Quick-links collapse into a compact dropdown on mobile.",
  },
  {
    id: "downloadable",
    label: "Downloadable",
    emphasis:
      "A `Download as PDF` button at the top right serializes the whole page (using window.print() with the print stylesheet) to a neat single-file PDF.",
  },
  {
    id: "shareable-card",
    label: "Shareable Card",
    emphasis:
      "Each entry has a `Copy share link` button that selects exactly that entry's anchor. Open Graph image metadata renders the entry as a card preview.",
  },
];

// ─── Cross-product entry list ────────────────────────────────────
//
// 100 topics × 12 shapes × 10 layouts = 12,000 unique titles. All
// `scaffold-vanilla`. Tags combine the topic's cross-tags, the topic
// category, the shape id, and the layout id.

export const CHEATSHEET_ENTRIES: CheatsheetEntry[] = CHEATSHEET_TOPICS.flatMap(
  (topic) =>
    CHEATSHEET_SHAPES.flatMap((shape) =>
      CHEATSHEET_LAYOUTS.map((layout) => ({
        name: `${topic.name} — ${shape.label} (${layout.label})`,
        topic,
        shape,
        layout,
        scaffold: "vanilla" as const,
        tags: [
          ...topic.tags,
          topic.category,
          shape.id,
          layout.id,
        ],
      })),
    ),
);
