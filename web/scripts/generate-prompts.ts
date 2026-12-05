/**
 * Generate 10,000+ community prompts from category templates.
 *
 * Usage:
 *   npx tsx scripts/generate-prompts.ts > /tmp/generated-prompts.js
 *
 * Then splice into seed-prompts.ts or run directly.
 *
 * Scaffold-aware: every emitted Prompt carries an explicit `scaffold`
 * field. Existing template families default to `next` (no behavior
 * change). Groups 1–4 add new generators that pick `vanilla`, `svelte`,
 * or `chatbot` per item — see `feature-prompts-library-expansion.md`.
 */

import type { ScaffoldId } from '../lib/promptTagCatalog';

const STACK_NEXT = `Use TypeScript, Next.js 14+ (App Router), and Tailwind CSS. Use Lucide React for icons. Add Framer Motion for animations. Support dark mode with class-based toggle. Make it fully responsive (mobile-first). Follow WCAG 2.1 AA accessibility standards.`;

const STACK_VANILLA = `Use TypeScript on Vite with vanilla DOM (no UI framework) and Tailwind CSS. Use Lucide via CDN script tag for icons. Support dark mode with a class toggle on <html>. Make it fully responsive (mobile-first). Follow WCAG 2.1 AA accessibility standards. Single index.html entry, one src/main.ts entry — keep the bundle small for fast preview builds.`;

const STACK_SVELTE = `Use TypeScript with SvelteKit (or Vite + Svelte 5) and Tailwind CSS. Use Lucide Svelte for icons. Use built-in Svelte transitions for animations. Support dark mode with a class toggle on <html>. Make it fully responsive (mobile-first). Follow WCAG 2.1 AA accessibility standards.`;

const STACK_REACT = `Use TypeScript on Vite with React 18+ and Tailwind CSS. Use Lucide React for icons. Add Framer Motion for animations. Support dark mode with a class-based toggle. Make it fully responsive (mobile-first). Follow WCAG 2.1 AA accessibility standards. Single-page SPA — no router, no SSR.`;

const STACK_CHATBOT = `Use TypeScript with the chatbot scaffold's preinstalled streaming chat plumbing and Tailwind CSS. Use Lucide React for icons. Stream tokens through the existing message-list component. Support dark mode with a class-based toggle. Make it fully responsive (mobile-first). Follow WCAG 2.1 AA accessibility standards.`;

export function stackFor(scaffold: ScaffoldId): string {
  switch (scaffold) {
    case 'vanilla': return STACK_VANILLA;
    case 'svelte':  return STACK_SVELTE;
    case 'next':    return STACK_NEXT;
    case 'react':   return STACK_REACT;
    case 'chatbot': return STACK_CHATBOT;
  }
}

// Backwards-compatibility shim for existing generator bodies that interpolate
// `${STACK}` directly. Defaults the stack paragraph to the Next.js scaffold,
// matching the historical behavior. New generators should call `stackFor(...)`
// with the scaffold the prompt is shaped for.
const STACK = STACK_NEXT;

// ─── Category Definitions ────────────────────────────────────────
// Each category has: tag, crossTags, and a generator that produces
// {title, description, tags, scaffold, content} objects.

export interface Prompt {
  title: string;
  description: string;
  tags: string[];
  scaffold: ScaffoldId;
  content: string;
}

/**
 * What a generator returns *before* finalize. `scaffold` is optional so
 * existing generators (which all default to Next.js) don't need per-call
 * edits; finalize fills the default and injects the `scaffold-*` mirror tag.
 * New generators (Groups 1–4) set `scaffold` explicitly per item.
 */
export interface GeneratorPrompt {
  title: string;
  description: string;
  tags: string[];
  scaffold?: ScaffoldId;
  content: string;
}

export type { ScaffoldId };

// ─── Helpers ─────────────────────────────────────────────────────

const CHART_TYPES = ["area chart", "bar chart", "line chart", "stacked bar chart", "donut chart"];
const SECONDARY_CHARTS = [
  "Geographic heat map showing regional distribution",
  "Funnel chart showing conversion pipeline stages",
  "Horizontal bar chart ranking top items by volume",
  "Scatter plot correlating two key metrics",
  "Stacked area chart showing category breakdown over time",
  "Treemap showing proportional category distribution",
  "Radar chart comparing multi-dimensional performance",
  "Waterfall chart showing cumulative changes",
  "Gauge charts for goal tracking with threshold zones",
  "Calendar heat map showing daily activity intensity",
];
const DESIGNS = [
  "Professional data-dense layout with muted blue palette",
  "Clean card-based grid with generous whitespace",
  "Dark executive dashboard with vibrant accent charts",
  "Minimal modern layout with subtle gradients",
  "Enterprise ops-center style with dense information panels",
];

function simpleHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function dashboardPrompts(
  industries: string[],
  extraTags: string[] = [],
): GeneratorPrompt[] {
  return industries.map((ind) => {
    const h = simpleHash(ind);
    const chart = CHART_TYPES[h % CHART_TYPES.length];
    const secondary = SECONDARY_CHARTS[h % SECONDARY_CHARTS.length];
    const design = DESIGNS[h % DESIGNS.length];
    return {
      title: `${ind} Dashboard`,
      description: `${ind} management dashboard with KPIs, charts, and real-time data.`,
      tags: ["dashboard", "analytics", ...extraTags],
      content: `Build a ${ind.toLowerCase()} management dashboard. ${STACK}

Features:
- KPI cards with key metrics, sparklines, and period-over-period change indicators
- Main ${chart} with date range picker and comparison toggle
- ${secondary}
- Data table with sortable columns, inline search, and CSV export
- Activity feed showing recent events with timestamp and status badges
- Filter sidebar with category, date range, and status selectors

Design: ${design}. Cards at top, charts center, table below. Status colors throughout. Mobile: scrollable card strip with collapsible sections.`,
    };
  });
}

function landingPagePrompts(
  verticals: { name: string; desc: string; tags: string[] }[],
): GeneratorPrompt[] {
  return verticals.map((v) => ({
    title: `${v.name} Landing Page`,
    description: `${v.desc} landing page with hero, features, pricing, and CTA sections.`,
    tags: ["landing-page", ...v.tags],
    content: `Build a ${v.name.toLowerCase()} landing page. ${STACK}

Features:
- Hero section with bold headline, subheadline, and primary CTA button
- Features grid with icon cards highlighting key benefits
- Social proof section with logos or metrics
- Pricing comparison if applicable
- FAQ accordion and final CTA section
- Sticky navigation with scroll-aware transparency

Design: Clean modern layout with generous whitespace. Scroll-triggered fade-in animations. Mobile-first with hamburger nav. Gradient or brand-colored accents.`,
  }));
}

function crudAppPrompts(
  entities: { name: string; fields: string; tags: string[] }[],
): GeneratorPrompt[] {
  return entities.map((e) => ({
    title: `${e.name} Manager`,
    description: `CRUD interface for managing ${e.name.toLowerCase()} with search, filters, and bulk actions.`,
    tags: ["crud", "admin", ...e.tags],
    content: `Build a ${e.name.toLowerCase()} management application. ${STACK}

Features:
- List view with sortable table showing ${e.fields}
- Create/edit form with validation and save confirmation
- Detail view with full record and activity history
- Search with filters and bulk select with batch actions
- Import/export via CSV with validation preview
- Audit log showing who changed what and when

Design: Admin panel aesthetic. Dense but readable tables. Inline editing where appropriate. Status badges and action dropdowns. Mobile: cards replace table rows.`,
  }));
}

function ecommercePrompts(
  stores: { name: string; niche: string; tags: string[] }[],
): GeneratorPrompt[] {
  return stores.map((s) => ({
    title: `${s.name} Store`,
    description: `${s.niche} e-commerce store with catalog, cart, and checkout flow.`,
    tags: ["e-commerce", ...s.tags],
    content: `Build a ${s.niche.toLowerCase()} e-commerce store. ${STACK}

Features:
- Product catalog with grid view, filters by category and price range
- Product detail page with image gallery, variants, and reviews
- Shopping cart with quantity adjustment and order summary
- Checkout flow with shipping and payment form
- Wishlist and recently viewed products
- Order confirmation with tracking placeholder

Design: Clean shopping aesthetic. Product cards with hover effects. Sticky cart summary on desktop. Mobile-optimized with bottom cart bar.`,
  }));
}

function gamePrompts(
  games: { name: string; desc: string; tags: string[] }[],
): GeneratorPrompt[] {
  return games.map((g) => ({
    title: g.name,
    description: `${g.desc} with scoring, levels, and mobile-friendly controls.`,
    tags: ["game", ...g.tags],
    content: `Build ${g.name.toLowerCase()}. ${STACK}

Features:
- Canvas or DOM-based game rendering at 60fps
- Keyboard and touch control support
- Score tracking with high score persistence in localStorage
- Level progression with increasing difficulty
- Pause/resume functionality
- Start screen, game over screen with replay option

Design: Game-appropriate aesthetic. Clean HUD with score and level. Smooth animations. Sound toggle. Mobile: on-screen controls with thumb-friendly layout.`,
  }));
}

function toolPrompts(
  tools: { name: string; desc: string; tags: string[] }[],
): GeneratorPrompt[] {
  return tools.map((t) => ({
    title: t.name,
    description: `${t.desc}`,
    tags: ["utility", "tool", ...t.tags],
    content: `Build ${t.name.toLowerCase()}. ${STACK}

Features:
- Clean input area with validation and instant feedback
- Real-time output updating as inputs change
- Copy-to-clipboard on all outputs
- History of recent operations saved in localStorage
- Dark/light mode toggle with appropriate contrast
- Mobile-responsive with stacked input/output layout

Design: Developer-tool aesthetic. Monospace where appropriate. Split-pane or tabbed layout. Compact and functional.`,
  }));
}

function chatbotPrompts(
  bots: { name: string; domain: string; tags: string[] }[],
): GeneratorPrompt[] {
  return bots.map((b) => ({
    title: `${b.name} Chatbot`,
    description: `AI chatbot for ${b.domain.toLowerCase()} with streaming responses and context memory.`,
    tags: ["chatbot", "ai-chat", ...b.tags],
    // Chatbot family ships against the chatbot scaffold (pre-wired streaming
    // + message list). Previously these defaulted to 'next' via finalize();
    // the explicit default fixes the scaffold mirror so the builder routes
    // these prompts to web/scaffolding/scaffold-chatbot/ directly.
    scaffold: "chatbot",
    content: `Build an AI ${b.domain.toLowerCase()} chatbot. ${stackFor("chatbot")}

Features:
- Chat interface with streaming AI responses and typing indicators
- Conversation history sidebar with search
- Context-aware follow-up questions
- Inline rich content (charts, cards, tables) in responses
- Export conversation as markdown or PDF
- Model/persona selector for different interaction styles

Design: Clean chat layout. User messages right, AI left. Code blocks with syntax highlighting. Smooth message entrance animations. Mobile: full-screen chat with collapsible history.`,
  }));
}

function portfolioPrompts(
  roles: { name: string; specialty: string; tags: string[] }[],
): GeneratorPrompt[] {
  return roles.map((r) => ({
    title: `${r.name} Portfolio`,
    description: `${r.specialty} portfolio with project showcase, about section, and contact form.`,
    tags: ["portfolio", "landing-page", ...r.tags],
    content: `Build a ${r.specialty.toLowerCase()} portfolio website. ${STACK}

Features:
- Hero with name, title, and professional tagline
- Project gallery with filterable categories and detail pages
- About section with bio, skills, and experience timeline
- Contact form with project type selector
- Downloadable resume button
- Social links and professional network connections

Design: Personal brand aesthetic. Image-forward project cards. Clean typography with display headings. Smooth scroll animations. Mobile: single-column with prominent CTA.`,
  }));
}

function bookingPrompts(
  services: { name: string; type: string; tags: string[] }[],
): GeneratorPrompt[] {
  return services.map((s) => ({
    title: `${s.name} Booking`,
    description: `Book ${s.type.toLowerCase()} appointments with calendar, providers, and confirmation.`,
    tags: ["booking", "calendar", ...s.tags],
    content: `Build a ${s.type.toLowerCase()} booking application. ${STACK}

Features:
- Service/provider selection with cards showing availability
- Calendar view with available time slots highlighted
- Booking form with contact info and special requests
- Confirmation page with calendar invite download
- My bookings list with reschedule and cancel options
- Automated reminder notification preferences

Design: Clean service-industry aesthetic. Calendar with color-coded availability. Step indicator for booking flow. Confirmation with checkmark animation. Mobile-first with large tap targets.`,
  }));
}

function marketplacePrompts(
  niches: { name: string; items: string; tags: string[] }[],
): GeneratorPrompt[] {
  return niches.map((n) => ({
    title: `${n.name} Marketplace`,
    description: `Two-sided marketplace for ${n.items.toLowerCase()} with listings, search, and messaging.`,
    tags: ["marketplace", "e-commerce", ...n.tags],
    content: `Build a ${n.items.toLowerCase()} marketplace. ${STACK}

Features:
- Listing cards with image, title, price, seller rating, and location
- Advanced search with category, price range, condition, and location filters
- Seller profiles with inventory, ratings, and response time
- In-app messaging between buyers and sellers
- Create listing form with photos, description, pricing, and shipping options
- Saved searches with notification alerts for new matches

Design: Marketplace aesthetic with trust signals. Card grid with hover effects. Filter sidebar collapsible on mobile. Seller badges for verification.`,
  }));
}

function blogPrompts(
  topics: { name: string; niche: string; tags: string[] }[],
): GeneratorPrompt[] {
  return topics.map((t) => ({
    title: `${t.name} Blog`,
    description: `${t.niche} blog with articles, categories, and newsletter signup.`,
    tags: ["blog", "content", ...t.tags],
    content: `Build a ${t.niche.toLowerCase()} blog. ${STACK}

Features:
- Article feed with featured post hero and category filters
- Article page with prose styling, table of contents, and reading time
- Author bio card with social links at article footer
- Category and tag pages with filtered article grids
- Newsletter signup form with email validation
- Search across articles with highlighted matches

Design: Reading-optimized typography. Clean card layouts. Progress bar on articles. Mobile single-column with sticky header.`,
  }));
}

function dataVizPrompts(
  charts: { name: string; type: string; tags: string[] }[],
): GeneratorPrompt[] {
  return charts.map((c) => ({
    title: `${c.name} Visualization`,
    description: `Interactive ${c.type.toLowerCase()} visualization with filters and export.`,
    tags: ["data-visualization", "analytics", ...c.tags],
    content: `Build an interactive ${c.type.toLowerCase()} visualization tool. ${STACK}

Features:
- Interactive chart with hover tooltips showing exact values
- Filter controls for date range, categories, and segments
- Data upload via CSV or JSON with auto-detection
- Toggle between chart types (bar, line, area, pie) where applicable
- Export chart as PNG/SVG and data as CSV
- Responsive chart that adapts to screen size

Design: Data-forward with clean chart styling. Consistent color palette. Generous tooltips. Dark mode with adjusted chart colors. Mobile: swipeable chart with summary cards above.`,
  }));
}

function devToolPrompts(
  tools: { name: string; desc: string; tags: string[] }[],
): GeneratorPrompt[] {
  return tools.map((t) => ({
    title: t.name,
    description: `${t.desc}`,
    tags: ["dev-tools", "developer-tools", ...t.tags],
    content: `Build ${t.name.toLowerCase()}. ${STACK}

Features:
- Clean input/output split-pane layout
- Syntax highlighting for code inputs and outputs
- Copy-to-clipboard on all outputs with confirmation toast
- Keyboard shortcuts for common actions
- History of recent operations in localStorage
- Import/export configuration as JSON

Design: IDE-inspired dark theme. Monospace fonts for code. Tabbed interface for multiple modes. Compact and information-dense.`,
  }));
}

function apiToolPrompts(
  apis: { name: string; desc: string; tags: string[] }[],
): GeneratorPrompt[] {
  return apis.map((a) => ({
    title: `${a.name} API Tool`,
    description: `${a.desc}`,
    tags: ["api", "developer-tools", ...a.tags],
    content: `Build ${a.name.toLowerCase()} API tool. ${STACK}

Features:
- Request builder with method, URL, headers, and body editors
- Response viewer with status code, headers, and formatted body
- Code generation for cURL, fetch, and language-specific HTTP clients
- Environment variable management for API keys and base URLs
- Request history with search and replay
- Collection organizer for grouping related requests

Design: Developer-tool aesthetic. Dark theme with syntax highlighting. Split-pane request/response layout. Status code colored badges.`,
  }));
}

function formBuilderPrompts(
  forms: { name: string; type: string; tags: string[] }[],
): GeneratorPrompt[] {
  return forms.map((f) => ({
    title: `${f.name} Form Builder`,
    description: `Build ${f.type.toLowerCase()} forms with drag-and-drop fields and validation.`,
    tags: ["forms", "components", ...f.tags],
    content: `Build a ${f.type.toLowerCase()} form builder. ${STACK}

Features:
- Drag-and-drop field palette with text, email, select, checkbox, radio, date, file upload
- Live form preview updating as fields are added and configured
- Field validation rules: required, min/max length, pattern, custom message
- Conditional logic: show/hide fields based on other field values
- Multi-step form support with progress indicator
- Export as HTML, React component, or JSON schema

Design: Builder aesthetic with field palette sidebar, canvas center, properties panel right. Smooth drag animations. Clean form preview.`,
  }));
}

function monitoringPrompts(
  systems: { name: string; type: string; tags: string[] }[],
): GeneratorPrompt[] {
  return systems.map((s) => ({
    title: `${s.name} Monitor`,
    description: `Real-time ${s.type.toLowerCase()} monitoring dashboard with alerts and history.`,
    tags: ["monitoring", "dashboard", ...s.tags],
    content: `Build a ${s.type.toLowerCase()} monitoring dashboard. ${STACK}

Features:
- Real-time metric cards with current value, trend sparkline, and status indicator
- Time-series chart with configurable time window (1h, 24h, 7d, 30d)
- Alert rules with configurable thresholds and notification preferences
- Alert history log with timestamp, severity, and acknowledgment status
- System health overview with green/amber/red status grid
- Incident timeline with correlation markers

Design: Dark ops-center aesthetic. Green/amber/red status colors. Auto-refreshing metrics. Dense information layout. Mobile: metric cards with drill-down.`,
  }));
}

// ── Marketing ─────────────────────────────────────────────────────
// Group 2 of feature-prompts-library-expansion.md. Cross-product of
// MARKETING_VERTICALS × MARKETING_LEAVES — see prompt-data-marketing.ts.
// Each leaf carries its own scaffold and growth flag so the dispatch is
// fully data-driven; this block is the only generate-prompts.ts code
// Group 2 owns.
function marketingPrompts(
  verticals: MarketingVertical[],
  leaves: MarketingLeafSpec[],
): GeneratorPrompt[] {
  const out: GeneratorPrompt[] = [];
  for (const leaf of leaves) {
    const stack = stackFor(leaf.scaffold);
    for (const v of verticals) {
      const tags = ["marketing", leaf.id, ...v.tags];
      if (leaf.growth && !tags.includes("growth")) tags.push("growth");
      out.push({
        title: `${v.name} ${leaf.titleSuffix}`,
        description: leaf.describe(v.name),
        tags,
        scaffold: leaf.scaffold,
        content: leaf.build(v.name, stack),
      });
    }
  }
  return out;
}

// ── Web3 ──────────────────────────────────────────────────────────
// Broad web3 surfaces beyond Crypto/Base/NFT (Group 1). Sub-leaves:
// dao / decentralized-storage / decentralized-identity / decentralized-social
// oracle / cross-chain / l2-tools / prediction-market / on-chain-analytics
// smart-contract-dev. 12 variants × 50 entries × 10 sub-leaves = ~6,000
// prompts; floor target is 500/sub-leaf.
import type { Web3Entry, Web3Variant } from './prompt-data-web3';

function web3Prompts(
  entries: Web3Entry[],
  variants: Web3Variant[],
): GeneratorPrompt[] {
  const out: GeneratorPrompt[] = [];
  for (const entry of entries) {
    for (const variant of variants) {
      const scaffold = variant.scaffold ?? entry.scaffold;
      const tags = ['web3', entry.archetype, ...entry.tags, ...(variant.extraTags ?? [])];
      out.push({
        title: `${entry.protocol} ${variant.suffix}`,
        description: variant.describe(entry),
        tags,
        scaffold,
        content: variant.build(entry, stackFor(scaffold)),
      });
    }
  }
  return out;
}

// ── Gaming ────────────────────────────────────────────────────────
// Esports / web3-gaming / mmo-tools / speedrun / game-streaming /
// tabletop / card-game / mobile-gaming / retro-gaming / gaming-news.
// 12 variants × 50 entries × 10 sub-leaves = ~6,000 prompts; floor
// target is 500/sub-leaf. `web3-gaming` lives here (gaming variant
// shape) but cross-tags `crypto` and `web3` per entry.
import type { GamingEntry, GamingVariant } from './prompt-data-gaming';

function gamingPrompts(
  entries: GamingEntry[],
  variants: GamingVariant[],
): GeneratorPrompt[] {
  const out: GeneratorPrompt[] = [];
  for (const entry of entries) {
    for (const variant of variants) {
      const scaffold = variant.scaffold ?? entry.scaffold;
      const tags = ['gaming', entry.archetype, ...entry.tags, ...(variant.extraTags ?? [])];
      out.push({
        title: `${entry.title} ${variant.suffix}`,
        description: variant.describe(entry),
        tags,
        scaffold,
        content: variant.build(entry, stackFor(scaffold)),
      });
    }
  }
  return out;
}

// ── Social ────────────────────────────────────────────────────────
// Group 3 of feature-prompts-library-expansion.md. Five platform
// generators (`socialFeedPrompts`, `tiktokPrompts`, `xDotComPrompts`,
// `linkedinPrompts`, `facebookPrompts`) each emit four shaped variants
// per entry: App, Studio, Insights, Embed. Defaults are scaffold-next;
// the Embed variant is forced to scaffold-vanilla (single embeddable
// widget, no routing); App / Studio / Insights honor `entry.scaffold`
// overrides so reactive single-feed previews can use scaffold-svelte.
import type { SocialAppEntry } from './prompt-data-social';

interface SocialPlatform {
  /** Canonical leaf tag, e.g. `'tiktok'`. */
  tag: string;
  /** Prose label, e.g. `'TikTok-style'`. */
  label: string;
  /** Cross-tags appended to every emitted prompt for this platform. */
  baseTags?: string[];
}

interface SocialShape {
  titleSuffix: string;
  scaffold: ScaffoldId;
  /** When true, an entry's `scaffold` override replaces this shape's default. */
  honorEntryOverride: boolean;
  extraTags?: string[];
  describe: (entryName: string, niche: string, platformLabel: string) => string;
  build: (entryName: string, niche: string, platformLabel: string, stack: string) => string;
}

/**
 * Mode dimension layered on top of (entry × shape). A mode applies a
 * cosmetic + audience treatment without changing the surface itself, so
 * the same App / Studio / Insights / Embed prompt can ship in seven
 * distinct flavors. The `'standard'` mode is a no-op (empty suffix and
 * empty overrides) so the byte-identical baseline output is preserved.
 *
 * Each non-standard mode contributes:
 *  - a unique title suffix (keeps dedup happy)
 *  - a tone note appended to the description
 *  - a design-override paragraph appended to the content
 *  - a `mode-<id>` tag so the UI can filter by aesthetic
 */
interface SocialMode {
  id: string;
  titleSuffix: string;
  toneNote: string;
  designOverride: string;
}

const SOCIAL_MODES: SocialMode[] = [
  {
    id: 'standard',
    titleSuffix: '',
    toneNote: '',
    designOverride: '',
  },
  {
    id: 'minimal',
    titleSuffix: ' — Minimal',
    toneNote: 'Restrained Swiss-grid presentation with generous whitespace.',
    designOverride: ` Aesthetic override: Swiss-grid layout with wide gutters, near-monochrome palette (one neutral plus a single muted accent), hairline 1px dividers in lieu of borders, and a single grotesque sans (Inter or similar) used at exactly three sizes. Reduce decorative motion to crossfades only. Targets a calm "just the content" audience that prefers reading over interaction.`,
  },
  {
    id: 'editorial',
    titleSuffix: ' — Editorial',
    toneNote: 'Magazine-grade typography with photo-forward storytelling.',
    designOverride: ` Aesthetic override: editorial layout treating the page like a long-form magazine spread. Pair a high-contrast serif display face (Playfair / GT Sectra style) with a humanist sans for body. Lead photography is full-bleed; pull-quotes punctuate every long block. Use asymmetric two-column grids on desktop and single-column with marginalia footnotes on mobile. Targets readers who want considered narrative pacing.`,
  },
  {
    id: 'playful',
    titleSuffix: ' — Playful',
    toneNote: 'Bold colors, chunky shapes, and tactile micro-interactions.',
    designOverride: ` Aesthetic override: playful layout with chunky rounded shapes (16–24px corner radius), an oversaturated five-color palette, oversized display type (Clash Display / Recoleta), and tactile micro-interactions on every interactive element (button squashes, card lift on hover, subtle confetti on key successes). Targets younger / consumer audiences and brand-led communities where personality matters more than density.`,
  },
  {
    id: 'dense-pro',
    titleSuffix: ' — Dense Pro',
    toneNote: 'Power-user dense layout with command palette and keyboard-first ergonomics.',
    designOverride: ` Aesthetic override: power-user dense layout. Reduce row height by ~30 %, surface a global Cmd-K command palette, expose every action via discoverable keyboard shortcuts (with a "?" overlay), and replace primary buttons with split-button menus where multiple variants exist. Use small-multiples charts instead of single hero panels. Targets professional operators who run this surface as a daily workspace.`,
  },
  {
    id: 'luxury',
    titleSuffix: ' — Luxury',
    toneNote: 'Dark + gold premium aesthetic with refined motion.',
    designOverride: ` Aesthetic override: dark-luxury palette built on near-black surfaces with warm-gold accents (#C8A45C). Pair a refined serif (DM Serif Display) with a neutral sans for utility text. Slow, considered motion: 350–500 ms easings, generous fade durations, no bounces. Reserve gold for primary actions and verified-status only. Targets premium / high-end audiences and verified-creator surfaces.`,
  },
  {
    id: 'brutalist',
    titleSuffix: ' — Brutalist',
    toneNote: 'High-contrast raw layout with monospaced typography.',
    designOverride: ` Aesthetic override: brutalist layout — monochrome with a single screaming accent (electric blue or hazard yellow), thick 2–3px black borders on every container, exposed grid lines, and monospaced type (JetBrains Mono / IBM Plex Mono) for both body and UI. Strip ornamentation: no shadows, no gradients, no rounded corners. Targets anti-aesthetic and indie-tech audiences who treat polish as suspect.`,
  },
];

function socialPlatformPrompts(
  items: SocialAppEntry[],
  platform: SocialPlatform,
  shapes: SocialShape[],
  modes: SocialMode[] = SOCIAL_MODES,
): GeneratorPrompt[] {
  const out: GeneratorPrompt[] = [];
  for (const e of items) {
    for (const s of shapes) {
      const scaffold: ScaffoldId = s.honorEntryOverride
        ? (e.scaffold ?? s.scaffold)
        : s.scaffold;
      const stack = stackFor(scaffold);
      const baseDescribe = s.describe(e.name, e.niche, platform.label);
      const baseContent = s.build(e.name, e.niche, platform.label, stack);
      for (const m of modes) {
        const tags = [
          platform.tag,
          ...(platform.baseTags ?? []),
          ...(e.tags ?? []),
          ...(s.extraTags ?? []),
        ];
        if (m.id !== 'standard') tags.push(`mode-${m.id}`);
        const description = m.toneNote
          ? `${baseDescribe} ${m.toneNote}`
          : baseDescribe;
        const content = m.designOverride
          ? `${baseContent}${m.designOverride}`
          : baseContent;
        out.push({
          title: `${e.name} ${s.titleSuffix}${m.titleSuffix}`,
          description,
          tags,
          scaffold,
          content,
        });
      }
    }
  }
  return out;
}

const SOCIAL_FEED_SHAPES: SocialShape[] = [
  {
    titleSuffix: 'Community App',
    scaffold: 'next',
    honorEntryOverride: true,
    describe: (n, niche) => `${n} — full ${niche} with feed, profiles, and posting flow.`,
    build: (n, niche, _label, stack) => `Build ${n}, a ${niche}. ${stack}

Features:
- Authenticated home feed with chronological + ranked toggles, infinite scroll, and pull-to-refresh
- Post composer supporting text, images, links, and polls; drafts saved to localStorage
- Threaded replies with reactions, share, and report actions
- Profile pages with bio, follower counts, posts grid, and follow/block controls
- Search across posts, people, and tags with recent-search history
- Notifications inbox with grouped reactions, replies, mentions, and follows

Design: Community-app aesthetic with a calm reading layout. Sticky composer on desktop, floating action button on mobile. Distinct visual treatment for the user's own posts. Mobile-first with a bottom tab bar for Home / Search / Compose / Notifications / Profile.`,
  },
  {
    titleSuffix: 'Creator Studio',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['creator-fund'],
    describe: (n, niche) => `${n} creator studio for managing posts, audience, and monetization in ${niche}.`,
    build: (n, niche, _label, stack) => `Build the creator studio for ${n}, a ${niche}. ${stack}

Features:
- Posts table with status (draft, scheduled, published), reach, and engagement columns
- Calendar view with drag-to-reschedule and bulk publish window
- Audience overview with growth chart, top followers, and demographic breakdown
- Monetization panel with tips, subscriptions, and revenue history
- Inbox unifying replies, DMs, and brand collaboration requests
- Cross-post pipeline with platform toggles and per-platform overrides

Design: Productivity-style studio aesthetic. Left nav, primary table center, contextual side panel for the selected post. Status badges throughout. Mobile: stacked cards with swipe actions for reschedule and archive.`,
  },
  {
    titleSuffix: 'Insights Dashboard',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['analytics'],
    describe: (n, niche) => `Insights dashboard for ${n} surfacing engagement and growth signals in ${niche}.`,
    build: (n, niche, _label, stack) => `Build an insights dashboard for ${n}, a ${niche}. ${stack}

Features:
- Headline KPI strip: followers, reach, impressions, engagement rate, and net follow change
- Time-series chart with daily / weekly / monthly granularity and period comparison
- Top posts table sorted by engagement with thumbnail preview and outlier flags
- Audience breakdown by location, language, and active hours
- Funnel chart from impression to follow conversion with drop-off callouts
- Exportable CSV + PNG snapshots and shareable view-only link

Design: Analytics dashboard aesthetic with calm muted palette. KPIs at top, primary chart center, supporting tables below. Auto-refresh every five minutes. Mobile: KPIs as a swipeable card strip; secondary charts collapse into accordion.`,
  },
  {
    titleSuffix: 'Embed Widget',
    scaffold: 'vanilla',
    honorEntryOverride: false,
    describe: (n, niche) => `Single-page embeddable feed widget for ${n} (${niche}) with copy-paste install.`,
    build: (n, niche, _label, stack) => `Build a single-page embeddable feed widget for ${n}, a ${niche}. ${stack}

Features:
- Single index.html that hosts a self-contained feed widget under 50 KB gzipped
- Five-most-recent posts rendered with avatar, handle, timestamp, and body
- Light + dark theme via a single data-theme attribute
- One copy-to-clipboard install snippet at the top of the page
- Optional theme + max-posts query params parsed from script-tag dataset
- No external runtime dependencies — vanilla TS, fetch, and minimal CSS only

Design: Compact widget aesthetic; zero chrome inside the embed itself. The host page shows a hero with the widget preview, an install snippet, and a theme toggle so embedders can verify both palettes. Mobile-first, narrow column friendly.`,
  },
];

const TIKTOK_SHAPES: SocialShape[] = [
  {
    titleSuffix: 'App',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['short-form-video'],
    describe: (n, niche) => `${n} — vertical short-form video app for ${niche}.`,
    build: (n, niche, _label, stack) => `Build ${n}, a vertical short-form video app for ${niche}. ${stack}

Features:
- Full-screen vertical video feed with snap-scrolling between clips and autoplay-with-sound by default
- Per-clip overlay: avatar, handle, caption, sound title, and like / comment / share / save buttons
- Comments drawer that doesn't pause playback, with reply threads and pinned creator replies
- Sound page that aggregates every clip using the same audio with a use-this-sound CTA
- Following / For You / Friends tab switcher at the top with persistent watch history
- Camera screen with timer, speed, beauty, and effects panel; multi-clip recording with trim

Design: Pure-black background, edge-to-edge video, high-contrast white UI. Right-rail action stack on phones; bottom-bar tabs for Home / Discover / Inbox / Profile. Smooth gesture-driven transitions. Captions never overlap action stack.`,
  },
  {
    titleSuffix: 'Creator Studio',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['short-form-video', 'creator-fund'],
    describe: (n, niche) => `${n} creator studio for short-form ${niche}, with uploads, drafts, and monetization.`,
    build: (n, niche, _label, stack) => `Build the creator studio for ${n}, a short-form video platform for ${niche}. ${stack}

Features:
- Uploads dashboard with thumbnail strip, status pills, and bulk-edit captions / sounds
- Drafts library with auto-save, hashtag suggestions, and storyboard preview
- Sound library showing trending audio with use-count, projected reach, and "use this sound" CTA
- Creator-fund panel with eligibility status, current period earnings, and projected payout
- Live shopping setup: product cart, host-only price overrides, and stream-readiness checklist
- Brand-collab inbox with offer cards, deliverable tracker, and contract preview

Design: Studio-app aesthetic, dark theme to match the player. Three-column layout (nav / table / detail) on desktop, single-column with a sticky upload-progress chip on mobile. Status colors green / amber / red. Charts use sparklines, not full panels — this is a workspace, not a dashboard.`,
  },
  {
    titleSuffix: 'Insights',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['short-form-video', 'analytics'],
    describe: (n, niche) => `Short-form video insights for ${n} (${niche}) with retention and FYP signals.`,
    build: (n, niche, _label, stack) => `Build an analytics insights surface for ${n}, a short-form video platform for ${niche}. ${stack}

Features:
- KPI strip: average watch-time, completion rate, FYP-impression share, follower delta, sound usage
- Retention curve per video showing drop-off by second, with hot spots and skip dips highlighted
- Top-clips leaderboard with thumbnail, completion %, share rate, and remix lineage badge
- Sound-trend table ranking trending audio with use-count delta and reach forecast
- Audience tab: active hours heat map, geo, follower-vs-non-follower viewer split
- Compare-mode that overlays this clip vs your last five clips on the same chart

Design: Dense data layout, dark theme. Retention curve is the hero panel; KPIs above; tables below. Hover scrubbing on the retention curve highlights the matching seconds in a synced video preview. Mobile: KPIs swipe; retention curve becomes its own full-screen view.`,
  },
  {
    titleSuffix: 'Embed Player',
    scaffold: 'vanilla',
    honorEntryOverride: false,
    extraTags: ['short-form-video'],
    describe: (n, niche) => `Embeddable single-clip player widget for ${n} (${niche}) with copy-paste install.`,
    build: (n, niche, _label, stack) => `Build a single-page embeddable vertical-video player widget for ${n}, a short-form ${niche}. ${stack}

Features:
- One index.html that hosts a 9:16 vertical-video player with autoplay-muted and tap-to-unmute
- Caption + creator handle pinned to the bottom-left of the player
- Like + share buttons on the right rail; like is local-only (localStorage)
- Light / dark theme via data-theme attribute on the host element
- Install snippet at the top of the page with copy-to-clipboard
- No external runtime dependencies — vanilla TS, native <video>, and minimal CSS

Design: Player chrome is minimal and edge-to-edge; the host page wraps it in a small device frame so embedders can preview both phone and inline-feed contexts. Mobile-first.`,
  },
];

const X_DOT_COM_SHAPES: SocialShape[] = [
  {
    titleSuffix: 'App',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['microblog'],
    describe: (n, niche) => `${n} — real-time microblog client for ${niche}.`,
    build: (n, niche, _label, stack) => `Build ${n}, a real-time microblog client for ${niche}. ${stack}

Features:
- Home timeline with For-You / Following / Lists tabs and chronological + ranked toggles
- Composer supporting text, image, GIF, poll, and quote-post; thread-mode for multi-post chains
- Reply-tree view with parent context above and chronological replies below
- Search with Top / Latest / People / Media / Lists tabs and saved-searches
- Bookmarks library with folders and inline notes
- Direct messages inbox with requests folder, encryption indicator, and per-thread mute

Design: Clean reading-first microblog layout. Left nav, center timeline, right rail with Trends and Who-to-follow on desktop. Mobile: bottom nav with Home / Search / Notifications / Messages / Profile and a floating compose button. Subtle quote-post nesting and clear visual hierarchy for replies.`,
  },
  {
    titleSuffix: 'Power Console',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['microblog'],
    describe: (n, niche) => `${n} multi-column power-user console for ${niche} with scheduling and lists.`,
    build: (n, niche, _label, stack) => `Build a multi-column power-user console for ${n}, a microblog client for ${niche}. ${stack}

Features:
- Customizable column layout (Home, Mentions, List, Search, DMs) saved to user prefs
- Scheduled-posts panel with calendar drag-to-reschedule and per-account selector
- Quick-compose modal triggered globally; supports threads, drafts, and templated replies
- Multi-account switcher with per-account inbox badges and profile headers
- Mute-filter studio with regex rules, expiry dates, and dry-run preview
- Saved-searches manager with daily-digest summaries

Design: Dense pro-app layout, dark + light themes. Drag handle between columns. Keyboard shortcuts surfaced in a help overlay (?). Mobile collapses columns to a swipeable carousel — no compromise on feature parity.`,
  },
  {
    titleSuffix: 'Analytics',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['microblog', 'analytics'],
    describe: (n, niche) => `Microblog analytics for ${n} (${niche}) with impression and engagement breakdowns.`,
    build: (n, niche, _label, stack) => `Build an analytics dashboard for ${n}, a microblog client for ${niche}. ${stack}

Features:
- KPI strip: impressions, engagements, profile visits, link clicks, follower delta
- Top-posts table with engagement rate, link CTR, and embed view-source signal
- Engagement-by-hour heat map with timezone selector
- Audience overview with location, language, and follower / non-follower split
- Conversion-tracking section with link UTMs and downstream pageview match
- Compare-mode overlaying current period vs previous period for any selected metric

Design: Calm analytics dashboard, light + dark themes. Charts use restrained palette; KPIs at top, time-series next, leaderboards below. Mobile: KPIs as swipe-strip, primary chart full-width, leaderboards as cards.`,
  },
  {
    titleSuffix: 'Embed',
    scaffold: 'vanilla',
    honorEntryOverride: false,
    extraTags: ['microblog'],
    describe: (n, niche) => `Single-post embeddable widget for ${n} (${niche}) with copy-paste install.`,
    build: (n, niche, _label, stack) => `Build a single-post embeddable widget for ${n}, a microblog client for ${niche}. ${stack}

Features:
- One index.html that hosts a single-post embed: author, handle, body, time, and metrics row
- Click-through to the full post on the parent app via a single configurable href
- Light / dark theme via data-theme; accent color via CSS variable
- Install snippet with copy-to-clipboard and live preview as the user toggles theme
- Optional thread-mode that renders up to three replies inline
- No runtime dependencies — vanilla TS, fetch, and minimal CSS

Design: The embed itself is chromeless and ~480 px wide. The host page surrounds it with the install instructions, theme toggle, and a column-width simulator (320 / 480 / 720 px). Mobile-first preview.`,
  },
];

const LINKEDIN_SHAPES: SocialShape[] = [
  {
    titleSuffix: 'App',
    scaffold: 'next',
    honorEntryOverride: true,
    describe: (n, niche) => `${n} — professional network app for ${niche}.`,
    build: (n, niche, _label, stack) => `Build ${n}, a professional network app for ${niche}. ${stack}

Features:
- Home feed with posts, articles, polls, and document carousels; ranked + recent toggles
- Profile pages with experience, education, skills, recommendations, and featured section
- Connections page with mutual-connection counts, "you may know" suggestions, and pending requests
- Messaging inbox with InMail-style premium messages and templated replies
- Job recommendations strip on the home feed and a dedicated jobs board with easy-apply
- Notifications inbox grouped by reactions, comments, mentions, and connection requests

Design: Professional-app aesthetic with restrained palette and clean typographic hierarchy. Card-based feed with cover images on long-form posts. Sticky top nav with Home / My Network / Jobs / Messaging / Notifications. Mobile: bottom tab bar with the same five sections.`,
  },
  {
    titleSuffix: 'Recruiter Studio',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['recruiter-pipeline'],
    describe: (n, niche) => `${n} recruiter studio for ${niche} with pipeline, scorecards, and InMail templates.`,
    build: (n, niche, _label, stack) => `Build the recruiter studio for ${n}, a professional network for ${niche}. ${stack}

Features:
- Open requisitions table with stage SLAs and aging warnings
- Kanban candidate pipeline with drag-to-stage and inline scorecard previews
- Structured scorecard editor with rubrics, owners, and consensus view
- Outbound InMail composer with templates, A/B variants, and personalization tokens
- Talent-pool CRM with passive-candidate nurture sequences and engagement timeline
- Compensation-band console with role × level matrix and offer letter preview

Design: Recruiter-workspace aesthetic. Left nav, kanban / table center, candidate detail in a right side-panel. Status badges throughout. Mobile: the kanban becomes a horizontal stage carousel; cards remain tappable to a candidate detail sheet.`,
  },
  {
    titleSuffix: 'Talent Insights',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['recruiter-pipeline', 'analytics'],
    describe: (n, niche) => `Talent insights for ${n} (${niche}) with hiring funnel and workforce analytics.`,
    build: (n, niche, _label, stack) => `Build a talent insights dashboard for ${n}, a professional network for ${niche}. ${stack}

Features:
- KPI strip: open reqs, time-to-hire, offer-acceptance rate, source-of-hire, diversity-of-hire
- Hiring-funnel chart per role with drop-off callouts and benchmark band
- Workforce-supply tab with skill availability + competitor intensity by region
- Compensation-benchmark panel comparing offers vs market by role and level
- Source-of-hire attribution with channel, recruiter, and referrer breakdown
- Exportable board-pack PDF with one-click hand-off to leadership

Design: Calm analytics dashboard, restrained palette. Funnel is the hero panel; KPIs above. Charts always carry confidence-interval shading on benchmarks. Mobile: KPIs as a strip; funnel as a vertical waterfall on small screens.`,
  },
  {
    titleSuffix: 'Public Profile Page',
    scaffold: 'vanilla',
    honorEntryOverride: false,
    extraTags: ['profile'],
    describe: (n, niche) => `Single-page public profile for ${n} (${niche}) with copy-paste install.`,
    build: (n, niche, _label, stack) => `Build a single-page public profile widget for ${n}, a professional network for ${niche}. ${stack}

Features:
- One index.html that renders a complete public profile: header, bio, experience, education, skills
- Static JSON-driven content so the same page can be reused for many profiles
- Light / dark theme via data-theme; accent color via CSS variable
- Optional contact-CTA panel with mailto + scheduling-link buttons
- "Share" button that copies the canonical profile URL to the clipboard
- No external runtime dependencies — vanilla TS, JSON, and minimal CSS

Design: Personal-brand layout with clear hierarchy and generous whitespace. The profile fits a single mobile viewport above the fold (header + bio + first role). Print stylesheet included. Mobile-first.`,
  },
];

const FACEBOOK_SHAPES: SocialShape[] = [
  {
    titleSuffix: 'App',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['feed'],
    describe: (n, niche) => `${n} — social network app for ${niche}.`,
    build: (n, niche, _label, stack) => `Build ${n}, a social network app for ${niche}. ${stack}

Features:
- Home feed mixing friends, pages, groups, and Reels; ranked + recent toggles with friends-only filter
- Composer supporting text, photo, video, check-in, life-event, and audience selector
- Groups tab with discovery, membership, and per-group notification settings
- Events tab with calendar view, RSVP shortcuts, and recurring-event recall
- Marketplace tab with category browse, saved searches, and seller messaging
- Notifications inbox grouped by friends, groups, events, marketplace, and pages

Design: Familiar social-network aesthetic with a left side-shortcut rail on desktop and a bottom tab bar on mobile. Distinct visual treatment per surface (groups carry their cover image; events carry their date strip). Friends-tier highlight on close-friend posts.`,
  },
  {
    titleSuffix: 'Group Studio',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['group'],
    describe: (n, niche) => `${n} group studio for ${niche} with member, post, and moderation tooling.`,
    build: (n, niche, _label, stack) => `Build the group studio for ${n}, a social network for ${niche}. ${stack}

Features:
- Members table with join date, post / comment counts, and warning history
- Pending-posts queue with inline approve / reject and templated rejection reasons
- Member-questions setup with required answers and auto-decline rules
- Group-rules editor with versioned history and a member-acknowledgment flow
- Insights panel: weekly active members, top contributors, and post-type mix
- Scheduled-posts library with seasonal templates and contributor permissions

Design: Studio aesthetic with calm palette. Three-column layout on desktop; member-detail in a right panel. Mobile: collapsing accordion sections per role (members / posts / rules). Moderator role lock on destructive actions.`,
  },
  {
    titleSuffix: 'Ads Manager',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['ads-manager-clone', 'marketing'],
    describe: (n, niche) => `${n} ads manager for ${niche} with campaign builder and attribution.`,
    build: (n, niche, _label, stack) => `Build the ads manager for ${n}, a social network for ${niche}. ${stack}

Features:
- Campaign builder wizard: objective → audience → placement → creative → budget
- Audience-targeting studio with interest, demographic, and lookalike controls
- A/B-test studio with creative variants, lift estimation, and winning-variant promotion
- Attribution dashboard with multi-touch model, view-through window, and incrementality
- Pixel-health monitor with drop alerts and recent-events stream
- Scheduled-reports builder with email or webhook delivery

Design: Pro-app layout with dense tables and a results pane on the right. Status badges throughout. Charts default to small multiples for fast comparison across ad sets. Mobile: builder collapses into a stepped wizard; reports panel is the primary view.`,
  },
  {
    titleSuffix: 'Event Page',
    scaffold: 'vanilla',
    honorEntryOverride: false,
    extraTags: ['events'],
    describe: (n, niche) => `Single-page public event page for ${n} (${niche}) with RSVP and copy-paste install.`,
    build: (n, niche, _label, stack) => `Build a single-page public event page widget for ${n}, a social network for ${niche}. ${stack}

Features:
- One index.html that renders a complete event page: cover image, title, date, location, host, RSVP button
- "Add to calendar" generating .ics for Apple / Google / Outlook
- Light / dark theme via data-theme; accent color matches the event's brand
- Optional attendee count + recent-RSVP avatars row (static, JSON-driven)
- Share button that copies the event URL to the clipboard
- No external runtime dependencies — vanilla TS, JSON, and minimal CSS

Design: Single-poster layout with the cover image as a hero. Below the fold: date strip, host card, description, location with embedded static map placeholder, RSVP section. Mobile-first; prints cleanly to one page.`,
  },
];

/**
 * Universal shapes that every platform inherits in addition to its own
 * platform-specific shapes. These cover surfaces every social platform
 * has — Onboarding, Notifications, Search & Discovery — and stay
 * platform-aware via the `platformLabel` parameter so the prose never
 * reads as generic.
 */
const UNIVERSAL_SOCIAL_SHAPES: SocialShape[] = [
  {
    titleSuffix: 'Onboarding',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['onboarding'],
    describe: (n, niche, label) => `${n} first-run onboarding for a ${label} ${niche}: account, interests, and first-follow flow.`,
    build: (n, niche, label, stack) => `Build the first-run onboarding experience for ${n}, a ${label} ${niche}. ${stack}

Features:
- Welcome screen with brand intro, animated logo, and a single primary CTA to start
- Account creation supporting email + password, OAuth providers, and optional phone verification
- Profile setup with avatar uploader, display name, bio, pronouns, and one accent color pick
- Interest picker with searchable topics and a minimum-of-three gate before Continue is enabled
- Suggested-people-to-follow grid pulled from chosen interests, with bulk follow + skip
- Notification + privacy preferences with sane defaults and a clear "you can change these later" footer

Design: Wizard-style stepper with a persistent progress bar at top and back / continue buttons at bottom. Each step is a single decision so the flow feels short. Mobile-first vertical layout; desktop centers a 480px column. Skip links remain visible for accessibility. Dark / light themes with high-contrast focus rings.`,
  },
  {
    titleSuffix: 'Notifications Center',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['notifications'],
    describe: (n, niche, label) => `${n} notifications center for a ${label} ${niche} with grouping, filters, and per-channel settings.`,
    build: (n, niche, label, stack) => `Build the notifications center for ${n}, a ${label} ${niche}. ${stack}

Features:
- Grouped notifications by type (reactions, replies, mentions, follows, DMs, system) with collapsible sections
- Inline mark-as-read, mute-thread, and turn-off-this-source actions on every row
- Quiet-hours scheduler with timezone picker and per-day overrides
- Per-channel settings: push, email, SMS, in-app — each with type-level toggles
- Unread badge counts in the nav, persisted across sessions and synced cross-device
- Empty / loading / error states plus a celebratory "you're all caught up" state

Design: Calm inbox aesthetic with monochrome groupings and a single accent for unread items. Sticky header with "Mark all read" and a filter chip strip. Mobile: full-width rows with swipe-to-dismiss and a bottom sheet for filters.`,
  },
  {
    titleSuffix: 'Search & Discovery',
    scaffold: 'next',
    honorEntryOverride: true,
    extraTags: ['search'],
    describe: (n, niche, label) => `${n} search and discovery surface for a ${label} ${niche} with trending, recent, and saved-search.`,
    build: (n, niche, label, stack) => `Build the search and discovery surface for ${n}, a ${label} ${niche}. ${stack}

Features:
- Top search bar with type-ahead suggestions grouped by category (people, posts, tags, places)
- Recent searches list with one-click clear and per-item delete
- Trending-now strip with category filters and refresh-on-pull
- Tabbed result pages: Top, Latest, People, Posts, Tags, Media — each with infinite scroll
- Saved searches with rename, alert toggle, and email-digest opt-in
- Empty-result state with suggested searches and "did you mean?" recovery

Design: Search-first layout with a full-width input that focuses on load. Result rows stay scannable: title, snippet, thumbnail, and metadata badge. Mobile: tab bar collapses to a swipeable strip; trending becomes a horizontally scrolling row.`,
  },
];

const SOCIAL_FEED_PLATFORM: SocialPlatform = { tag: 'social', label: 'community-style', baseTags: [] };
const TIKTOK_PLATFORM: SocialPlatform = { tag: 'tiktok', label: 'TikTok-style', baseTags: ['social'] };
const X_DOT_COM_PLATFORM: SocialPlatform = { tag: 'x-com', label: 'X.com-style', baseTags: ['social'] };
const LINKEDIN_PLATFORM: SocialPlatform = { tag: 'linkedin', label: 'LinkedIn-style', baseTags: ['social'] };
const FACEBOOK_PLATFORM: SocialPlatform = { tag: 'facebook', label: 'Facebook-style', baseTags: ['social'] };

function socialFeedPrompts(items: SocialAppEntry[]): GeneratorPrompt[] {
  return socialPlatformPrompts(items, SOCIAL_FEED_PLATFORM, [...SOCIAL_FEED_SHAPES, ...UNIVERSAL_SOCIAL_SHAPES]);
}
function tiktokPrompts(items: SocialAppEntry[]): GeneratorPrompt[] {
  return socialPlatformPrompts(items, TIKTOK_PLATFORM, [...TIKTOK_SHAPES, ...UNIVERSAL_SOCIAL_SHAPES]);
}
function xDotComPrompts(items: SocialAppEntry[]): GeneratorPrompt[] {
  return socialPlatformPrompts(items, X_DOT_COM_PLATFORM, [...X_DOT_COM_SHAPES, ...UNIVERSAL_SOCIAL_SHAPES]);
}
function linkedinPrompts(items: SocialAppEntry[]): GeneratorPrompt[] {
  return socialPlatformPrompts(items, LINKEDIN_PLATFORM, [...LINKEDIN_SHAPES, ...UNIVERSAL_SOCIAL_SHAPES]);
}
function facebookPrompts(items: SocialAppEntry[]): GeneratorPrompt[] {
  return socialPlatformPrompts(items, FACEBOOK_PLATFORM, [...FACEBOOK_SHAPES, ...UNIVERSAL_SOCIAL_SHAPES]);
}

// ── Crypto + Base + NFT (Group 1) ────────────────────────────────
// Three generators consume the typed entries in `prompt-data-crypto.ts`:
//   - cryptoAppPrompts   → leaf tag `crypto`        (target ≥ 800)
//   - baseNetworkPrompts → leaf tag `base-network`  (target ≥ 600)
//   - nftPrompts         → leaf tag `nft`           (target ≥ 800)
// Prose is shaped per `archetype`; design varies via simpleHash so
// repeated archetypes don't collapse into identical content. Scaffold
// is taken from the entry — vanilla for single-page mints / claim
// portals / calculators / mini-apps, next for protocols and dashboards.

import type { CryptoLikeEntry } from "./prompt-data-crypto";

const CRYPTO_DESIGNS: string[] = [
  "Pro-trader aesthetic with dark background, neon green/red P&L accents, dense numeric grid, monospace numerals",
  "Clean modern dApp layout with generous whitespace, soft gradient hero, mobile-first cards, light + dark themes",
  "Terminal-style mono dashboard with high information density, keyboard shortcuts, and blinking activity indicators",
  "Sleek glassmorphism with frosted panels, gradient mesh background, and subtle motion on data updates",
  "Minimal flat design with a single brand accent color and generous typography for first-time DeFi users",
];

const CRYPTO_FEATURES_DEFAULT: string[] = [
  "Wallet connection with multi-wallet support (injected, WalletConnect, Coinbase, smart-wallet)",
  "Network switcher with auto-detect and add-network prompt",
  "Live balance and token-approvals panel with one-click revoke",
  "Action panel with input validation, gas estimate, and slippage settings",
  "Transaction confirmation modal with explorer deep link and copy-tx-hash",
  "Activity feed with status (pending / confirmed / failed) and replace-or-cancel options",
];

const CRYPTO_FEATURES_BY_ARCHETYPE: Record<string, string[]> = {
  "trading-dashboard": [
    "Spot price ticker with 1h / 24h / 7d / 30d / YTD selectors and sparkline",
    "TradingView-style candlestick chart with EMA / RSI / MACD overlays and drawing tools",
    "Order book depth chart and recent trades feed updating in real time",
    "Market screener with sortable columns (price, change, volume, market cap, FDV)",
    "Watchlist with custom alerts on price, volume, and funding-rate thresholds",
    "Portfolio summary card with allocation donut and unrealized P&L per position",
  ],
  "defi-protocol": [
    "Strategy explainer card with risk score, audit links, and TVL trend",
    "Deposit / withdraw flow with token approval, allowance editor, and gas estimate",
    "APY breakdown showing base yield, boosts, and reward tokens with claim CTA",
    "Position table with health factor, share of pool, and earned rewards",
    "Strategy stats panel with TVL, fees-earned, and time-weighted APY chart",
    "Rebalance / harvest activity log with explorer-deep-linked transactions",
  ],
  "wallet-ui": [
    "Account overview with multi-chain balances grouped by network",
    "Send flow with address book, contact resolution, and gas tier selector",
    "Receive flow with QR code, ENS / Basenames lookup, and chain badge",
    "Token list with hide-spam toggle, custom-token import, and price feed",
    "NFT tab with collection grouping and floor-price column",
    "Transaction history with filters (sent / received / contract) and CSV export",
  ],
  "token-launch": [
    "Sale schedule timer with phases (allowlist / public / claim) and live status",
    "Allocation widget with eligibility check, max-cap, and per-wallet limit",
    "Vesting visualization with cliff, slope, and unlocked-vs-locked donut",
    "Claim flow with batch-claim support and Merkle proof fallback",
    "Buy flow with token-in selector, conversion rate, and slippage guardrails",
    "FAQ + tokenomics tab with treasury allocation chart and audit links",
  ],
  "governance-portal": [
    "Proposal list with status badges (Pending / Active / Succeeded / Defeated / Executed)",
    "Proposal detail with markdown body, on-chain actions, and discussion link",
    "Voting widget with For / Against / Abstain, voting-power preview, and reason field",
    "Delegation hub with delegate cards, statements, and voting-history graphs",
    "Treasury panel with token holdings, runway, and recent inflows / outflows",
    "Voter activity heat map showing participation by week and address segment",
  ],
  "bridge-ui": [
    "Source-and-destination chain pickers with route preview and security model badge",
    "Token selector with cross-chain price quote and minimum-received display",
    "Bridge form with fee breakdown, slippage, and ETA per route",
    "Status tracker with step-by-step progress and replay-on-fail option",
    "Recent bridges feed with explorer links on both source and destination",
    "Liquidity health panel showing utilization and available capacity per route",
  ],
  "dex-frontend": [
    "Swap form with auto-best-route, price impact, slippage, and minimum-received",
    "Order book or pool depth chart with mid-price marker and unfilled-order overlay",
    "Limit / TWAP / DCA tabs sharing the same token-pair context",
    "LP positions table with in-range indicator, fees-earned, and rebalance CTA",
    "Pool analytics page with TVL, fees, and APR over time",
    "Transaction modal with route explanation and aggregator-source disclosure",
  ],
  staking: [
    "Stake form with amount, lock-duration slider, and projected reward chart",
    "Validator / strategy picker with commission, uptime, and slashing history",
    "Position card with claim / re-stake / unstake actions and cooldown timer",
    "Rewards calendar with epoch markers and per-epoch claim history",
    "Boost panel showing veToken balance, gauge weight, and bribe income",
    "Health monitor with slash alerts, missed-attestation warnings, and validator status",
  ],
  lending: [
    "Markets list with supply APY, borrow APY, utilization, and total-supply column",
    "Supply / withdraw flow with collateral toggle and instant health-factor preview",
    "Borrow / repay flow with auto-repay option and liquidation-price callout",
    "Position dashboard with health factor, e-mode toggle, and per-asset risk score",
    "Risk panel with liquidation history, cap utilization, and oracle source",
    "Interest-rate model chart with kink and current utilization indicator",
  ],
  "perp-dex": [
    "Order ticket with market / limit / stop tabs, leverage slider, and margin mode toggle",
    "Funding rate ticker with countdown to next settlement and 8-hour history bar",
    "Open positions table with mark price, liquidation price, P&L, and partial-close",
    "Order history and trade history tabs with filters and CSV export",
    "Liquidation map and open-interest histogram across price levels",
    "Risk panel with margin ratio, available margin, and notional exposure caps",
  ],
};

const BASE_FEATURES_DEFAULT: string[] = [
  "Coinbase Smart Wallet connect with passkey onboarding and gas-sponsored first action",
  "Basenames lookup with avatar resolution and copy-handle button",
  "Onchain action button (mint / claim / vote / tip) with sponsored-transaction toast",
  "Activity feed showing recent on-chain interactions with the dApp",
  "Frame-friendly preview that renders cleanly inside Farcaster casts",
  "Mobile-first layout sized for the Coinbase Wallet in-app browser",
];

const BASE_FEATURES_BY_ARCHETYPE: Record<string, string[]> = {
  "base-onchain-game": [
    "Onchain game state stored in a smart contract with deterministic moves",
    "Lobby with open challenges, active matches, and recent-results leaderboard",
    "Real-time match view with on-chain settlement and replay-from-events option",
    "Ranked / casual modes with ELO-style rating and seasonal resets",
    "Spectator mode with cast-to-Farcaster-frame share button",
    "Wager / entry-fee flow with refund-on-tie logic and clear payout rules",
  ],
  "base-tipping": [
    "Recipient profile with Basenames, avatar, and creator bio",
    "Tip amount picker with presets (1¢ / 25¢ / $1 / $5) and custom input",
    "Memo field with optional public message attached to the on-chain receipt",
    "Top-tippers leaderboard with weekly / all-time toggles",
    "Streaming-tip option for continuous support over a chosen duration",
    "Receipt page with shareable Farcaster frame and explorer deep link",
  ],
  "base-builder-quest": [
    "Quest list with difficulty tag, reward badge, and completion percentage",
    "Step-by-step task UI with on-chain proof checks and contract-link breadcrumbs",
    "Progress meter with streak count and per-quest reward preview",
    "Builder profile page with completed-quest grid and onchain CV link",
    "Leaderboard ranked by completed quests, streak length, and reward tokens earned",
    "Mentor / pair-up panel that matches new builders with experienced mentors",
  ],
  "base-leaderboard": [
    "Ranking table with rank, address (Basenames-resolved), score, and trend arrow",
    "Time-window toggle (24h / 7d / 30d / season / all-time) with deep-link preserved",
    "Filter chips by category (DeFi / Social / NFT / Gaming) and chain (Base only)",
    "Per-row drill-down with on-chain activity timeline and contract heatmap",
    "Top-3 podium with avatars, badges, and Farcaster-share button",
    "Search and self-rank pin so a viewer's address is always visible",
  ],
  "base-mini-app": [
    "Single-screen mini-app sized to the Farcaster frame canvas (default 1.91:1)",
    "Three primary buttons mapped to frame actions with consistent labels",
    "Onchain action triggered via a transaction frame with a clear confirmation step",
    "Result state rendered as a shareable image card with the user's outcome",
    "Lightweight client-side state — no backend session, all state derives from chain or frame inputs",
    "Loading state under 200ms perceived; sponsored gas where the action is read-light",
  ],
  "smart-wallet": [
    "Passkey-based account creation with no-seed-phrase onboarding",
    "Sub-account hierarchy with permissioned spending and session keys",
    "Sponsored-transaction console with paymaster picker and budget cap",
    "Approve-and-use flow that batches approvals into the action transaction",
    "Recovery setup with social guardians and threshold approval",
    "Connected dApps manager with per-dApp permissions and revoke buttons",
  ],
  "base-nft": [
    "Mint widget with phase-aware UI (allowlist / public / sold-out) and price preview",
    "Sponsored mint option for free or contest mints",
    "Mint receipt rendered as a Farcaster frame image with collection art",
    "Holder gating (token-bound) for follow-up content or events",
    "Royalty disclosure with creator splits and on-chain enforcement notes",
    "Post-mint sharing flow with deep links to OpenSea, Zora, and Farcaster",
  ],
  "base-creator-economy": [
    "Creator profile with subscribe / tip / mint actions surfaced together",
    "Drop schedule with countdown, allowlist, and remaining-supply meter",
    "Subscriber-only feed gated by membership pass NFT or stream balance",
    "Revenue dashboard for the creator with tips, mints, and subscriptions broken out",
    "Comment / reaction stream with on-chain receipts and abuse mute controls",
    "Cross-post button that publishes a Farcaster cast and an X post simultaneously",
  ],
  "base-perpetuals": [
    "Cross-margin trading view with consolidated equity bar and margin ratio",
    "Order ticket with leverage slider, sponsored-gas option, and slippage toggle",
    "Funding rate panel sized for the Coinbase Wallet in-app browser",
    "Position card with mark / liquidation prices and partial-close action",
    "Risk warnings with live margin-call countdown when health drops",
    "Frame-friendly P&L share card celebrating closed wins or honest losses",
  ],
  "base-prediction-market": [
    "Market detail page with resolution criteria, oracle source, and end-time",
    "Buy YES / NO interface with implied-probability display and slippage cap",
    "Position panel with shares, average price, and projected payout",
    "Resolution panel with clear UMA / oracle settlement status and dispute link",
    "Trending markets carousel and category filter (sports / politics / crypto / culture)",
    "Frame-friendly bet-share card so casters can recruit counter-bets",
  ],
};

const NFT_DESIGNS: string[] = [
  "Gallery-first layout with edge-to-edge artwork, restrained typography, and dark gallery walls",
  "Curator-magazine layout with editorial typography, large headers, and slow scroll reveals",
  "Pop-art neon layout with high-contrast accents and animated borders on hover",
  "Minimal monochrome layout with thin rules, asymmetric grid, and centered captions",
  "Mobile-first card stream layout with edge-snapped images and bottom action bar",
];

const NFT_FEATURES_DEFAULT: string[] = [
  "Hero artwork with quick-view modal and high-resolution zoom",
  "Collection metadata block with creator, supply, royalties, and verification badge",
  "Action panel (mint / buy / bid / list) with wallet-aware availability",
  "Activity feed with sales, transfers, and listings filterable by event type",
  "Holder list with anonymized leaderboard and trait-distribution drilldown",
  "Share panel with Farcaster, X, and direct-link options for the asset",
];

const NFT_FEATURES_BY_ARCHETYPE: Record<string, string[]> = {
  "nft-marketplace": [
    "Search-first home page with trending collections, top movers, and editor's pick rail",
    "Collection page with floor / volume / sales / unique-holder stats and time-window toggle",
    "Item detail with offers panel, listing history, and price-history chart",
    "Buyer-side flow (buy / make offer / batch buy) with explicit fee breakdown and royalty disclosure",
    "Seller-side flow (list / accept-offer / bulk-list) with sweep-floor protections",
    "Notifications panel for outbid alerts, accepted offers, and floor changes on watchlisted collections",
  ],
  "nft-mint-page": [
    "Single-page mint flow with hero artwork, supply meter, and primary mint CTA",
    "Phase indicator (allowlist / public / sold-out) with eligibility-aware messaging",
    "Quantity stepper bound by per-wallet cap with live total-cost preview",
    "Wallet-connect with auto-network-switch to the collection's chain",
    "Post-mint celebration with share-to-Farcaster button and reveal-when-ready notice",
    "Roadmap and provenance panel below the fold with creator bio and audit link",
  ],
  "nft-gallery": [
    "Masonry grid with infinite scroll, edge-aware lazy loading, and zoom-on-hover",
    "Filter rail with traits, price range, and time-on-market and an applied-filters chip strip",
    "Item card with floor-aware pricing, last-sold marker, and quick-bid action",
    "Collection-switcher rail with curator-pinned collections and recent-views",
    "Lightbox view with up-next prefetch and swipe / keyboard navigation",
    "Curator notes panel with editorial commentary on featured pieces",
  ],
  "nft-rarity-explorer": [
    "Trait frequency table with rarity-weight column and quick-filter checkboxes",
    "Top-rare items grid sorted by composite rarity score with method disclosure",
    "Item detail showing trait list, rarity rank diff, and floor-vs-rarity comparison",
    "Rarity heatmap visualizing trait clusters and outliers",
    "Watchlist for rare-trait combinations with floor-change alerts",
    "Methodology page documenting the rarity formula and adjustments",
  ],
  "nft-stake": [
    "Stake / unstake panel with multi-select for batch staking",
    "Reward dashboard showing earned tokens, projected yield, and lock-end timer",
    "Tier system that boosts rewards for traits, durations, or multi-NFT bundles",
    "Cooldown queue with claim / cancel options and in-progress timers",
    "Position history with claimed amounts, dates, and explorer deep links",
    "Strategy picker for vaults that wrap NFTs into yield-generating positions",
  ],
  "nft-airdrop": [
    "Eligibility checker that takes an address or ENS and returns the allocation",
    "Claim form with Merkle-proof fallback for off-chain snapshot drops",
    "Vesting schedule with cliff / slope and an unlocked-vs-locked claim breakdown",
    "Allocation explainer with the rules used to compute eligibility",
    "Confirmation page with on-chain receipt and a share-to-Farcaster card",
    "FAQ covering snapshot date, expiry, and unclaimed-allocation behavior",
  ],
  "generative-art": [
    "Live algorithm canvas that re-runs on seed changes with copy-seed action",
    "Parameter panel exposing tuneable inputs (palette, density, noise, etc.)",
    "Mint flow that captures the active seed and outputs deterministic on-chain art",
    "Collection grid showing prior outputs with seed hashes for reproducibility",
    "Export options for SVG / PNG / video at preset resolutions",
    "About panel describing the algorithm and the artist's intent",
  ],
  "profile-pic-collection": [
    "Avatar viewer with trait sidebar and rarity badges",
    "Set-as-PFP flow that updates ENS, Basenames, Lens, and Farcaster avatars where wired",
    "Trait combiner preview to compare multiple owned avatars side by side",
    "Holder gallery with floor-aware pricing and quick-list / unlist toggles",
    "Story page introducing the collection lore and creator team",
    "Holder-only Discord / Farcaster channel link that verifies via signature",
  ],
  "nft-music": [
    "Album / track player with on-chain royalty disclosure under the play button",
    "Mint flow for the track or album with edition-size meter",
    "Streaming overlay that pays the artist by held-edition or stream count",
    "Playlist builder where each track ties to its mint contract for one-click collecting",
    "Liner-notes tab with credits, lyrics, and the artist's commentary",
    "Holder-only bonus content that unlocks for verified token holders",
  ],
  "nft-domains": [
    "Search bar with availability check, suggested alternatives, and bulk-search mode",
    "Domain detail page with bid / buy actions, sales history, and floor comparison",
    "Renewal manager for owned domains with expiry alerts and bulk-renew",
    "Resolver setup for ENS / Basenames / SNS records with type-aware fields",
    "Trends rail with high-volume names, recent registrations, and watchlists",
    "Subdomain issuer for owners to delegate sub-names with custom records",
  ],
  "nft-membership-pass": [
    "Membership tier explainer with benefits and pass-mint CTA",
    "Holder-gated content unlock (articles / video / streams) verified by signature",
    "Member directory with opt-in profiles and Farcaster handles",
    "Calendar of member-only events with RSVP via signature",
    "Renewal page if the pass is time-bound, with auto-renewal toggle",
    "Transfer / gift flow with optional message rendered on the receipt",
  ],
  "nft-event-ticketing": [
    "Event detail with date, venue, lineup, and ticket-tier mint buttons",
    "Seat map or general-admission selector with allocation-aware availability",
    "Ticket QR generator that re-rolls cryptographically per scan",
    "Resale flow with creator-set price ceilings and royalty enforcement",
    "Check-in console for organizers with batch-scan and revoke actions",
    "Post-event collectible drop tied to the original ticket as a holder reward",
  ],
  "nft-real-world-asset": [
    "Asset detail page with custodian disclosure, redemption rules, and audit links",
    "Buy / bid flow that records the on-chain title alongside off-chain custody info",
    "Holder dashboard with redemption status and shipping-or-claim flow",
    "Provenance timeline showing prior holders, certifications, and inspection records",
    "KYC modal where required, with clear data-handling and storage disclosure",
    "Insurance panel showing coverage status, limits, and claim instructions",
  ],
  "nft-game-item": [
    "Inventory grid grouped by slot (weapon / armor / accessory / mount)",
    "Item detail with stat block, rarity, and a 3D / spinning preview when applicable",
    "Trade flow with in-game price, market floor, and recent-sale comparison",
    "Loadout builder with stat totals and synergy hints",
    "Crafting / fusion console with input slots, success rate, and reward preview",
    "Game-context preview that shows the item rendered inside its game world",
  ],
};

function shapedCryptoContent(
  name: string,
  scaffold: ScaffoldId,
  features: string[],
  designs: string[],
): string {
  const h = simpleHash(name);
  const design = designs[h % designs.length];
  return `Build ${name.toLowerCase()}. ${stackFor(scaffold)}

Features:
${features.map((f) => `- ${f}`).join("\n")}

Design: ${design}. Connected-wallet state should swap clearly to a connect-wallet CTA. Mobile: stack panels vertically with the primary action sticky at the bottom.`;
}

function cryptoAppPrompts(items: CryptoLikeEntry[]): GeneratorPrompt[] {
  return items.map((item) => ({
    title: item.name,
    description: `${item.name} — ${item.archetype.replace(/-/g, " ")} crypto application with wallet, action flow, and live state.`,
    tags: item.tags,
    scaffold: item.scaffold,
    content: shapedCryptoContent(
      item.name,
      item.scaffold,
      CRYPTO_FEATURES_BY_ARCHETYPE[item.archetype] ?? CRYPTO_FEATURES_DEFAULT,
      CRYPTO_DESIGNS,
    ),
  }));
}

function baseNetworkPrompts(items: CryptoLikeEntry[]): GeneratorPrompt[] {
  return items.map((item) => ({
    title: item.name,
    description: `${item.name} — ${item.archetype.replace(/-/g, " ")} on Base with smart-wallet onboarding, sponsored gas, and Farcaster-frame share.`,
    tags: item.tags,
    scaffold: item.scaffold,
    content: shapedCryptoContent(
      item.name,
      item.scaffold,
      BASE_FEATURES_BY_ARCHETYPE[item.archetype] ?? BASE_FEATURES_DEFAULT,
      CRYPTO_DESIGNS,
    ),
  }));
}

function nftPrompts(items: CryptoLikeEntry[]): GeneratorPrompt[] {
  return items.map((item) => ({
    title: item.name,
    description: `${item.name} — ${item.archetype.replace(/-/g, " ")} NFT experience with wallet-aware actions and gallery presentation.`,
    tags: item.tags,
    scaffold: item.scaffold,
    content: shapedCryptoContent(
      item.name,
      item.scaffold,
      NFT_FEATURES_BY_ARCHETYPE[item.archetype] ?? NFT_FEATURES_DEFAULT,
      NFT_DESIGNS,
    ),
  }));
}

// ── Cross-Model Targeting (Group 4) ──────────────────────────────
//
// `modelTargetedPrompts` consumes typed entries from
// `prompt-data-models.ts`. Each emitted Prompt is a "copy this prompt
// to <Model>" recipe page — the rendered HTML is a single-page, vanilla
// scaffold. The recipe body shows the model's native chat format
// scaffold and tool/function spec verbatim so the user can paste it
// straight into the model's API call.
//
// Census target (Group 4): chatgpt | grok | openclaw | hermes |
// claude | gemini | llama  >= 500 each. Cross-product is sized to
// land ~1,200 / model — see prompt-data-models.ts.

import type {
  ModelSpec,
  ModelPromptEntry,
} from "./prompt-data-models";

const MODEL_DESIGNS: string[] = [
  "Documentation-style page with TOC on the left, prompt body in the center, and a copy button next to every fenced code block",
  "Compact single-pane layout with a hero card stating the use-case, monospace code panels, and a sticky model+format-version badge",
  "Terminal-style mono dashboard with green-on-black code blocks, breadcrumb showing model > use-case > variant, keyboard-shortcut hints",
  "Minimal whitespace-heavy layout with a single big code panel, persistent copy button, and a collapsible 'why this works' explainer",
  "Tabbed layout: 'Prompt' / 'Variables' / 'Tool Spec' tabs each with their own copy button, plus a top-of-page model-format reference card",
];

function shapedModelContent(
  model: ModelSpec,
  useCase: string,
  variant: { id: string; label: string; guidance: string },
): string {
  const h = simpleHash(model.label + useCase + variant.id);
  const design = MODEL_DESIGNS[h % MODEL_DESIGNS.length];
  return `Build a single-page "copy this prompt to ${model.label}" recipe page. ${stackFor("vanilla")}

This page is a working prompt-engineering recipe shaped for ${model.label} (format version ${model.formatVersion}). The recipe targets the use case: "${useCase}". Variant: ${variant.label}.

Features:
- Header showing model name, format version (${model.formatVersion}), and use-case label
- Format blurb panel: ${model.formatBlurb}
- Primary "Prompt" code block with copy-to-clipboard button containing the full prompt template (system / user / assistant turns shaped for ${model.label})
- "Variant guidance" panel: ${variant.guidance}
- Native chat-format example block (read-only, monospace, with copy button):
\`\`\`
${model.scaffoldExample}
\`\`\`
- Native tool / function-call format block (read-only, monospace, with copy button):
\`\`\`
${model.toolFormatExample}
\`\`\`
- "Variables" panel listing every {{placeholder}} in the prompt with a default value and an editable input that live-updates the rendered prompt block
- One-click "Copy full prompt" button anchored to the top-right
- Footer with a deep link to the model's official prompt-format docs

Design: ${design}. Mobile: stack code blocks vertically with the copy button anchored to the top of each block, and collapse the variables panel into an accordion under the primary prompt.`;
}

function modelTargetedPrompts(
  items: ModelPromptEntry[],
  modelsById: Record<string, ModelSpec>,
): GeneratorPrompt[] {
  return items.map((item) => {
    const model = modelsById[item.modelId];
    if (!model) {
      throw new Error(
        `prompt-data-models: unknown model id "${item.modelId}" for entry "${item.name}"`,
      );
    }
    return {
      title: item.name,
      description: `${model.label} prompt template — ${item.useCase} shaped for the ${item.variant.label.toLowerCase()} variant. Drop-in recipe; copy and paste into the ${model.label} API.`,
      tags: item.tags,
      scaffold: item.scaffold,
      content: shapedModelContent(model, item.useCase, item.variant),
    };
  });
}

// ── Vanilla Cheatsheets / Reference Pages (Group 6 task 6.5) ─────
//
// The vanilla scaffold was sitting at ~17.8% post-Group-4 (target
// 30%). Single-page reference content — cheatsheets, workflow guides,
// comparison tables, glossaries, FAQs, tutorial walkthroughs,
// reference cards — is exactly the workload the vanilla scaffold is
// designed for: small bundle, fast preview, no router, no SSR. This
// generator consumes typed entries from `prompt-data-cheatsheets.ts`.
//
// Cross-product (100 topics × 12 shapes × 10 layouts = 12,000) lifts
// vanilla's share of the corpus toward the 30% target.

import type { CheatsheetEntry } from "./prompt-data-cheatsheets";

const CHEATSHEET_BASE_FEATURES: string[] = [
  "Sticky page header with the topic name, last-updated stamp, and a one-line subtitle",
  "Search-as-you-type filter that hides non-matching entries client-side without a network round-trip",
  "Copy-to-clipboard button on every code block, with a 1-second `Copied!` toast confirming the action",
  "Anchor link on every section heading; clicking copies the deep link to the clipboard",
  "Dark-mode toggle wired to `prefers-color-scheme` with an explicit override that persists in localStorage",
  "Footer with a `Suggest an edit` link and a print-this-page button that triggers `window.print()`",
];

function shapedCheatsheetContent(item: CheatsheetEntry): string {
  return `Build a single-page ${item.topic.category} for "${item.topic.name}". ${stackFor("vanilla")}

This is a static, content-rich reference page — no router, no auth, no SSR. The page renders entirely from a single index.html and one src/main.ts entry. Every code block has a copy button.

Features:
${CHEATSHEET_BASE_FEATURES.map((f) => `- ${f}`).join("\n")}
- Layout variant (${item.layout.label}): ${item.layout.emphasis}

Design: ${item.shape.design}

Mobile: collapse multi-column layouts into a single column under 720px; the search bar stays sticky to the top, and any side-rail TOC moves into a slide-in drawer behind a hamburger button.`;
}

function cheatsheetPrompts(items: CheatsheetEntry[]): GeneratorPrompt[] {
  return items.map((item) => ({
    title: item.name,
    description: `${item.topic.name} — single-page ${item.topic.category} reference (vanilla scaffold; copy-friendly, printable).`,
    tags: item.tags,
    scaffold: item.scaffold,
    content: shapedCheatsheetContent(item),
  }));
}

// ── Scaffold Rebalance — svelte widgets + extra chatbot flows ────
//
// After Groups 1–6 landed, scaffold distribution was Next.js-heavy
// (~68% next, ~0.2% svelte, ~0.3% chatbot). The plan calls for ~30%
// vanilla / 20% svelte / 45% next / 5% react/chatbot. Two generators
// here add the missing bulk on the under-served scaffolds without
// touching other groups' blocks:
//   - widgetPrompts        → svelte single-page reactive widgets
//   - chatbotFlowPrompts   → chatbot conversational interfaces
// The existing `chatbotPrompts` is also fixed to default scaffold to
// 'chatbot' (was implicitly 'next' via finalize), reclaiming ~942
// existing chatbot-family prompts to the right scaffold.

import type { WidgetEntry } from "./prompt-data-widgets";
import type { ChatbotFlowEntry } from "./prompt-data-chatbot-flows";

const WIDGET_DESIGNS: string[] = [
  "Tight single-card layout with the active state front and center; secondary controls collapsed behind a settings icon",
  "Edge-to-edge canvas widget with no chrome inside the embed; host page provides title + install snippet",
  "Compact hero-and-controls split: the live state takes the top half, the controls panel sits below",
  "Vertical strip widget sized for sidebar embedding; tall narrow viewport with stacked controls",
  "Floating-overlay widget that snaps to a corner on the host page with drag-to-reposition memory",
];

function widgetContent(item: WidgetEntry): string {
  const h = simpleHash(item.name);
  const design = WIDGET_DESIGNS[h % WIDGET_DESIGNS.length];
  return `Build a ${item.subject.toLowerCase()} ${item.archetype.replace(/-/g, " ")} reactive widget. ${stackFor("svelte")}

Features:
- Single-purpose Svelte component that renders one widget — no router, no multi-page navigation
- Reactive state with Svelte 5 runes ($state / $derived / $effect) so updates are instant and minimal
- Local persistence via localStorage so widget state survives a refresh; one explicit "reset" action
- Theme: ${item.theme} — pick palette, type scale, and motion to match
- Keyboard support for the primary action and accessible focus ring on every interactive element
- Embeddable build artifact: the widget should drop into any host page as a single <script type="module"> tag

Design: ${design}. ${item.theme}-flavored visuals throughout. Mobile-first: the widget should look correct at 320px wide and at full embed width.`;
}

function widgetPrompts(items: WidgetEntry[]): GeneratorPrompt[] {
  return items.map((item) => ({
    title: item.name,
    description: `${item.name} — single-page reactive ${item.archetype.replace(/-/g, " ")} widget shipped on the svelte scaffold for fast preview.`,
    tags: item.tags,
    scaffold: item.scaffold,
    content: widgetContent(item),
  }));
}

const CHATBOT_FLOW_DESIGNS: string[] = [
  "Clean chat layout with user messages right-aligned, assistant left-aligned, and a slim header showing persona + tone",
  "Focus-mode chat with a centered conversation column, generous line height, and a collapsible system-prompt panel",
  "Console-style chat with monospace assistant turns, copy-message button on every assistant block, and a keyboard-shortcut hint bar",
  "Mobile-first chat with a sticky composer, swipe-to-reveal-actions on each message, and a quick-reply chip rail above the composer",
  "Editorial chat layout with display typography for the assistant, minimal chrome, and a one-line sticky persona bar at the top",
];

function chatbotFlowContent(item: ChatbotFlowEntry): string {
  const h = simpleHash(item.name);
  const design = CHATBOT_FLOW_DESIGNS[h % CHATBOT_FLOW_DESIGNS.length];
  return `Build an AI ${item.persona.toLowerCase()} for a ${item.useCase.toLowerCase()}, with a ${item.tone.toLowerCase()} tone. ${stackFor("chatbot")}

Features:
- Streaming chat thread (token-by-token) with a typing indicator while the assistant generates
- System-prompt block tuned to the persona "${item.persona}" and tone "${item.tone}", surfaced in a collapsible header
- Use-case-aware suggested prompts above the composer, refreshed when a conversation starts
- Conversation history sidebar with search, rename, pin, and archive actions
- Inline rich content (cards, tables, charts) rendered from assistant turns when relevant to the use-case
- Export current conversation as markdown or PDF; share-link copies a redacted transcript
- Persona / tone switcher in settings — picking a different combination starts a new conversation thread

Design: ${design}. The composer is sticky to the bottom on mobile and pinned in the center column on desktop. Long messages collapse with a "Show more" affordance, never truncated.`;
}

function chatbotFlowPrompts(items: ChatbotFlowEntry[]): GeneratorPrompt[] {
  return items.map((item) => ({
    title: item.name,
    description: `${item.name} — chatbot scaffold conversational interface for ${item.useCase.toLowerCase()} with persona "${item.persona}" and ${item.tone.toLowerCase()} tone.`,
    tags: item.tags,
    scaffold: item.scaffold,
    content: chatbotFlowContent(item),
  }));
}

// ─── Import data ─────────────────────────────────────────────────
import {
  DASHBOARD_INDUSTRIES,
  LANDING_PAGE_VERTICALS,
  ECOMMERCE_STORES,
  GAME_VARIANTS,
  CRUD_ENTITIES,
  CHATBOT_DOMAINS,
  TOOL_VARIANTS,
  PORTFOLIO_ROLES,
  BOOKING_SERVICES,
  MARKETPLACE_NICHES,
} from "./prompt-data";

// ── Crypto + Base + NFT data (Group 1) ───────────────────────────
import { CRYPTO_APPS, BASE_DAPPS, NFT_PROJECTS } from "./prompt-data-crypto";

// ── Social platform data (Group 3) ───────────────────────────────
import {
  SOCIAL_FEED_APPS,
  TIKTOK_APPS,
  X_DOT_COM_APPS,
  LINKEDIN_APPS,
  FACEBOOK_APPS,
} from "./prompt-data-social";

// ── Cross-model data (Group 4) ───────────────────────────────────
import {
  MODEL_PROMPT_ENTRIES,
  MODELS_BY_ID,
} from "./prompt-data-models";

// ─── Import expansion data (fills weak categories) ───────────────
// Static import so the script runs in plain CJS (no top-level await).
// Cast through `unknown` because the expansion module has many named
// exports of differing shapes; consumers below check for presence per key.
import * as ExpansionData from "./prompt-data-expansion";
const EXP: Record<string, any[]> = ExpansionData as unknown as Record<string, any[]>;

// ── Marketing data (Group 2) ─────────────────────────────────────
import {
  MARKETING_LEAVES,
  MARKETING_VERTICALS,
  type MarketingLeafSpec,
  type MarketingVertical,
} from "./prompt-data-marketing";

// ── Web3 data (broad web3 surfaces beyond Crypto/Base/NFT) ───────
import { WEB3_ENTRIES, WEB3_VARIANTS } from "./prompt-data-web3";

// ── Gaming data (esports, web3-gaming, MMO/tabletop/card/retro) ──
import { GAMING_ENTRIES, GAMING_VARIANTS } from "./prompt-data-gaming";

// ── Group 6 Top-up data ──────────────────────────────────────────
// Group 6 of feature-prompts-library-expansion.md owns the top-up
// sweep (advisory leaves below the 500 floor) and Phase B-aligned
// deepening (mobile-app, ai-agents, vertical-saas, web3-gaming,
// creator-economy, enterprise-tools). Cross-product of
// (entries × shapes × angles) per category yields ~15k unique prompts.
import {
  TOPUP_CATEGORIES,
  type TopupCategory,
  type TopupEntry,
  type TopupShape,
  type TopupAngle,
} from "./prompt-data-topup";
import { TOPUP_CATEGORIES_2 } from "./prompt-data-topup-2";
import { TOPUP_CATEGORIES_3 } from "./prompt-data-topup-3";

// ── Scaffold rebalance data (svelte widgets + chatbot flows) ─────
import { SVELTE_WIDGETS } from "./prompt-data-widgets";
import { CHATBOT_FLOWS } from "./prompt-data-chatbot-flows";

// ── Vanilla cheatsheets / reference pages (Group 6 task 6.5) ─────
import { CHEATSHEET_ENTRIES } from "./prompt-data-cheatsheets";

function merge<T>(base: T[], expansion: T[] | undefined): T[] {
  return expansion ? [...base, ...expansion] : base;
}

// ── Group 6 Top-up generator ─────────────────────────────────────
//
// Single generic emitter shared across every Group 6 category. Each
// (entry × shape × angle) tuple becomes one prompt; the angle label is
// embedded in the title in parentheses so titles remain unique inside
// the cross-product. Tags combine the category leaf, the category's
// extraTags, and the entry's tags.
function topupPromptsFor(category: TopupCategory): GeneratorPrompt[] {
  const out: GeneratorPrompt[] = [];
  for (const shape of category.shapes) {
    const stack = stackFor(shape.scaffold);
    for (const angle of category.angles) {
      for (const e of category.entries) {
        out.push(buildTopupPrompt(category, shape, angle, e, stack));
      }
    }
  }
  return out;
}

function buildTopupPrompt(
  category: TopupCategory,
  shape: TopupShape,
  angle: TopupAngle,
  entry: TopupEntry,
  stack: string,
): GeneratorPrompt {
  const tagSet = new Set<string>([
    category.leaf,
    ...category.extraTags,
    ...entry.tags,
  ]);
  const tags = Array.from(tagSet);

  const interpolate = (template: string): string =>
    template
      .replace(/\$\{name\}/g, entry.name)
      .replace(/\$\{niche\}/g, entry.niche);

  const title = `${entry.name} ${shape.suffix} (${angle.label})`;
  const description = interpolate(shape.describe);
  const featureLines = shape.features.map((f) => `- ${f}`).join('\n');
  const content =
    `Build a ${entry.niche} ${shape.suffix.toLowerCase()} aimed at ${angle.flavor}. ${stack}\n` +
    `\nFeatures:\n${featureLines}\n` +
    `\nDesign: ${shape.design}`;

  return {
    title,
    description,
    tags,
    scaffold: shape.scaffold,
    content,
  };
}

// ─── Generate All Categories ─────────────────────────────────────

export function generateAll(): Prompt[] {
  const all: GeneratorPrompt[] = [];

  // ── Dashboards ─────────────────────────────────────────────
  all.push(...dashboardPrompts(merge(DASHBOARD_INDUSTRIES, EXP.DASHBOARD_INDUSTRIES_EXPANSION), ["saas"]));

  // ── Landing Pages ─────────────────────────────────────────
  all.push(...landingPagePrompts(merge(LANDING_PAGE_VERTICALS, EXP.LANDING_PAGE_VERTICALS_EXPANSION)));

  // ── E-Commerce ────────────────────────────────────────────
  all.push(...ecommercePrompts(merge(ECOMMERCE_STORES, EXP.ECOMMERCE_STORES_EXPANSION)));

  // ── Games ─────────────────────────────────────────────────
  all.push(...gamePrompts(merge(GAME_VARIANTS, EXP.GAME_VARIANTS_EXPANSION)));

  // ── CRUD / CRM ────────────────────────────────────────────
  all.push(...crudAppPrompts(merge(CRUD_ENTITIES, EXP.CRUD_ENTITIES_EXPANSION)));

  // ── Chatbots ──────────────────────────────────────────────
  all.push(...chatbotPrompts(merge(CHATBOT_DOMAINS, EXP.CHATBOT_DOMAINS_EXPANSION)));

  // ── Tools ─────────────────────────────────────────────────
  all.push(...toolPrompts(merge(TOOL_VARIANTS, EXP.TOOL_VARIANTS_EXPANSION)));

  // ── Portfolios ────────────────────────────────────────────
  all.push(...portfolioPrompts(merge(PORTFOLIO_ROLES, EXP.PORTFOLIO_ROLES_EXPANSION)));

  // ── Bookings ──────────────────────────────────────────────
  all.push(...bookingPrompts(merge(BOOKING_SERVICES, EXP.BOOKING_SERVICES_EXPANSION)));

  // ── Marketplaces ──────────────────────────────────────────
  all.push(...marketplacePrompts(merge(MARKETPLACE_NICHES, EXP.MARKETPLACE_NICHES_EXPANSION)));

  // ── Blogs ─────────────────────────────────────────────────
  if (EXP.BLOG_TOPICS) all.push(...blogPrompts(EXP.BLOG_TOPICS));

  // ── Data Visualizations ───────────────────────────────────
  if (EXP.DATA_VIZ_CHARTS) all.push(...dataVizPrompts(EXP.DATA_VIZ_CHARTS));

  // ── Dev Tools ─────────────────────────────────────────────
  if (EXP.DEV_TOOL_ENTRIES) all.push(...devToolPrompts(EXP.DEV_TOOL_ENTRIES));

  // ── API Tools ─────────────────────────────────────────────
  if (EXP.API_TOOL_ENTRIES) all.push(...apiToolPrompts(EXP.API_TOOL_ENTRIES));

  // ── Form Builders ─────────────────────────────────────────
  if (EXP.FORM_BUILDER_ENTRIES) all.push(...formBuilderPrompts(EXP.FORM_BUILDER_ENTRIES));

  // ── Monitoring ────────────────────────────────────────────
  if (EXP.MONITORING_ENTRIES) all.push(...monitoringPrompts(EXP.MONITORING_ENTRIES));

  // ── Expansion round 3 (filling all under-100 categories) ──
  if (EXP.DASHBOARD_INDUSTRIES_EXPANSION_3) all.push(...dashboardPrompts(EXP.DASHBOARD_INDUSTRIES_EXPANSION_3, ["monitoring"]));
  if (EXP.DATA_VIZ_EXPANSION_3) all.push(...dataVizPrompts(EXP.DATA_VIZ_EXPANSION_3.map((d: any) => ({ name: d.name, type: d.desc || d.type || d.name, tags: d.tags }))));
  if (EXP.DEV_TOOL_DEBUG_EXPANSION_3) all.push(...devToolPrompts(EXP.DEV_TOOL_DEBUG_EXPANSION_3));
  // Helper: map {name,desc,tags} → whatever the template function expects
  const asEcom = (arr: any[]) => arr.map((d: any) => ({ name: d.name, niche: d.desc || d.niche || d.name, tags: d.tags }));
  const asBlog = (arr: any[]) => arr.map((d: any) => ({ name: d.name, niche: d.desc || d.name, tags: d.tags }));
  const asCrud = (arr: any[]) => arr.map((d: any) => ({ name: d.name, fields: d.desc || d.fields || "name, status, date", tags: d.tags }));
  const asApi = (arr: any[]) => arr.map((d: any) => ({ name: d.name, desc: d.desc || d.name, tags: d.tags }));
  const asBook = (arr: any[]) => arr.map((d: any) => ({ name: d.name, type: d.desc || d.type || d.name, tags: d.tags }));
  const asLanding = (arr: any[]) => arr.map((d: any) => ({ name: d.name, desc: d.desc || d.name, tags: d.tags }));
  const asForm = (arr: any[]) => arr.map((d: any) => ({ name: d.name, type: d.desc || d.type || d.name, tags: d.tags }));

  if (EXP.SUBSCRIPTION_EXPANSION_3) all.push(...ecommercePrompts(asEcom(EXP.SUBSCRIPTION_EXPANSION_3)));
  if (EXP.BLOG_EXPANSION_3) all.push(...blogPrompts(asBlog(EXP.BLOG_EXPANSION_3)));
  if (EXP.CRUD_TASKS_EXPANSION_3) all.push(...crudAppPrompts(asCrud(EXP.CRUD_TASKS_EXPANSION_3)));
  if (EXP.API_TOOL_EXPANSION_3) all.push(...apiToolPrompts(asApi(EXP.API_TOOL_EXPANSION_3)));
  if (EXP.SEO_TOOL_EXPANSION_3) all.push(...toolPrompts(EXP.SEO_TOOL_EXPANSION_3));
  if (EXP.FORM_BUILDER_EXPANSION_3) all.push(...formBuilderPrompts(asForm(EXP.FORM_BUILDER_EXPANSION_3)));
  if (EXP.CONFERENCE_BOOKING_EXPANSION_3) all.push(...bookingPrompts(asBook(EXP.CONFERENCE_BOOKING_EXPANSION_3)));
  if (EXP.EVM_TOOL_EXPANSION_3) all.push(...toolPrompts(EXP.EVM_TOOL_EXPANSION_3));
  if (EXP.DESIGN_SYSTEM_EXPANSION_3) all.push(...devToolPrompts(EXP.DESIGN_SYSTEM_EXPANSION_3));
  if (EXP.EMAIL_TOOL_EXPANSION_3) all.push(...toolPrompts(EXP.EMAIL_TOOL_EXPANSION_3));
  if (EXP.CHANGELOG_EXPANSION_3) all.push(...crudAppPrompts(asCrud(EXP.CHANGELOG_EXPANSION_3)));
  if (EXP.PODCAST_EXPANSION_3) all.push(...landingPagePrompts(asLanding(EXP.PODCAST_EXPANSION_3)));
  if (EXP.INTERACTIVE_TOOL_EXPANSION_3) all.push(...toolPrompts(EXP.INTERACTIVE_TOOL_EXPANSION_3));
  if (EXP.INTERNAL_TOOL_EXPANSION_3) all.push(...crudAppPrompts(EXP.INTERNAL_TOOL_EXPANSION_3));
  if (EXP.NOTES_EXPANSION_3) all.push(...toolPrompts(EXP.NOTES_EXPANSION_3));
  if (EXP.NEWSLETTER_EXPANSION_3) all.push(...toolPrompts(EXP.NEWSLETTER_EXPANSION_3));
  if (EXP.WORKFLOW_EXPANSION_3) all.push(...toolPrompts(EXP.WORKFLOW_EXPANSION_3));
  if (EXP.GALLERY_EXPANSION_3) all.push(...toolPrompts(EXP.GALLERY_EXPANSION_3));
  if (EXP.SEARCH_EXPANSION_3) all.push(...toolPrompts(EXP.SEARCH_EXPANSION_3));
  if (EXP.HABITS_QUIZ_CALC_EXPANSION_3) all.push(...toolPrompts(EXP.HABITS_QUIZ_CALC_EXPANSION_3));
  if (EXP.DIRECTORY_LISTING_EXPANSION_3) all.push(...crudAppPrompts(EXP.DIRECTORY_LISTING_EXPANSION_3));
  if (EXP.VIDEO_SIMULATION_EXPANSION_3) all.push(...toolPrompts(EXP.VIDEO_SIMULATION_EXPANSION_3));
  if (EXP.KANBAN_WIZARD_GAMIFICATION_EXPANSION_3) all.push(...toolPrompts(EXP.KANBAN_WIZARD_GAMIFICATION_EXPANSION_3));

  // ── Marketing (Group 2) ──────────────────────────────────
  all.push(...marketingPrompts(MARKETING_VERTICALS, MARKETING_LEAVES));

  // ── Crypto + Base + NFT (Group 1) ────────────────────────
  all.push(...cryptoAppPrompts(CRYPTO_APPS));
  all.push(...baseNetworkPrompts(BASE_DAPPS));
  all.push(...nftPrompts(NFT_PROJECTS));

  // ── Social platform clones (Group 3) ─────────────────────
  all.push(...socialFeedPrompts(SOCIAL_FEED_APPS));
  all.push(...tiktokPrompts(TIKTOK_APPS));
  all.push(...xDotComPrompts(X_DOT_COM_APPS));
  all.push(...linkedinPrompts(LINKEDIN_APPS));
  all.push(...facebookPrompts(FACEBOOK_APPS));

  // ── Cross-model targeted prompts (Group 4) ───────────────
  all.push(...modelTargetedPrompts(MODEL_PROMPT_ENTRIES, MODELS_BY_ID));

  // ── Web3 family (broad web3 beyond Crypto/Base/NFT) ──────
  all.push(...web3Prompts(WEB3_ENTRIES, WEB3_VARIANTS));

  // ── Gaming family (esports, web3-gaming, tabletop, etc.) ─
  all.push(...gamingPrompts(GAMING_ENTRIES, GAMING_VARIANTS));

  // ── Group 6 Top-up + reserve families (first wave) ───────
  for (const category of TOPUP_CATEGORIES) {
    all.push(...topupPromptsFor(category));
  }

  // ── Group 6 Bulk-fill (second wave) ──────────────────────
  for (const category of TOPUP_CATEGORIES_2) {
    all.push(...topupPromptsFor(category));
  }

  // ── Group 6 Reserve close-out (third wave) ───────────────
  // ai-agents, creator-economy, enterprise-internal-tools — closes
  // the three "pending" reserve rows in the plan's Reserve table.
  for (const category of TOPUP_CATEGORIES_3) {
    all.push(...topupPromptsFor(category));
  }

  // ── Scaffold rebalance — svelte widgets + chatbot flows ──
  all.push(...widgetPrompts(SVELTE_WIDGETS));
  all.push(...chatbotFlowPrompts(CHATBOT_FLOWS));

  // ── Scaffold rebalance — vanilla cheatsheets / reference pages ──
  all.push(...cheatsheetPrompts(CHEATSHEET_ENTRIES));

  /* ── Legacy inline data (kept for reference, now superseded by imports) ──
  all.push(
    ...dashboardPrompts([
      "Automotive Dealership_LEGACY",
      "Architecture Firm", "Marketing Agency", "Recruitment Agency", "Travel Agency",
      "Event Planning", "Photography Studio", "Fitness Center", "Yoga Studio",
      "Salon and Spa", "Restaurant Chain", "Coffee Shop", "Brewery Taproom",
      "Wine Bar", "Food Truck Fleet", "Catering Company", "Bakery",
      "Florist Shop", "Pet Store", "Bookstore", "Music Store",
      "Art Gallery", "Antique Shop", "Thrift Store", "Hardware Store",
      "Garden Center", "Auto Repair Shop", "Car Wash", "Dry Cleaner",
      "Laundromat", "Print Shop", "Tattoo Parlor", "Barber Shop",
      "Daycare Center", "Tutoring Center", "Driving School", "Dance Studio",
      "Martial Arts Dojo", "Swimming Pool", "Golf Course", "Bowling Alley",
      "Escape Room", "Trampoline Park", "Ski Resort", "Campground",
      "Marina", "Airport Lounge", "Coworking Space", "Self Storage",
      "Moving Company", "Cleaning Service", "Landscaping Company", "Plumbing Service",
      "Electrical Service", "HVAC Service", "Pest Control", "Security Service",
      "IT Support", "Web Hosting", "Domain Registrar", "VPN Service",
      "Cloud Infrastructure", "Data Center", "Telecom Provider", "ISP",
      "Ride Share Fleet", "Delivery Service", "Courier Service", "Logistics Company",
      "Warehouse", "Supply Chain", "Manufacturing Plant", "Quality Control",
      "Research Lab", "Clinical Trial", "Pharmaceutical", "Biotech Startup",
      "Non-Profit", "Charity Foundation", "Religious Organization", "Political Campaign",
      "Student Union", "Alumni Association", "Sports League", "Esports Team",
      "Podcast Network", "YouTube Channel", "Streaming Platform", "News Outlet",
      "Magazine Publisher", "Book Publisher", "Music Label", "Film Production",
    ], ["saas"]),
  );

  // ── Landing Pages ──────────────────────────────────────────
  all.push(
    ...landingPagePrompts([
      { name: "Dental Clinic", desc: "Modern dental practice", tags: ["healthcare"] },
      { name: "Law Firm", desc: "Professional law firm", tags: ["agency"] },
      { name: "Accounting Firm", desc: "Tax and accounting services", tags: ["finance"] },
      { name: "Architecture Studio", desc: "Architecture and design studio", tags: ["creative", "portfolio"] },
      { name: "Veterinary Clinic", desc: "Animal healthcare practice", tags: ["healthcare"] },
      { name: "Daycare Center", desc: "Child care center", tags: ["education"] },
      { name: "Driving School", desc: "Driving instruction school", tags: ["education", "booking"] },
      { name: "Dance Academy", desc: "Dance school and academy", tags: ["education", "creative"] },
      { name: "Martial Arts Gym", desc: "Martial arts training center", tags: ["fitness", "booking"] },
      { name: "Yoga Retreat", desc: "Wellness yoga retreat center", tags: ["wellness", "booking"] },
      { name: "Meditation App", desc: "Mindfulness meditation app", tags: ["wellness", "mobile-app"] },
      { name: "Meal Kit Service", desc: "Meal kit delivery service", tags: ["food", "subscription"] },
      { name: "Pet Grooming", desc: "Pet grooming service", tags: ["booking"] },
      { name: "House Cleaning", desc: "Residential cleaning service", tags: ["booking"] },
      { name: "Moving Company", desc: "Professional moving service", tags: ["booking"] },
      { name: "Car Detailing", desc: "Auto detailing service", tags: ["booking"] },
      { name: "Photography Service", desc: "Professional photography", tags: ["creative", "photography"] },
      { name: "Videography Service", desc: "Video production service", tags: ["creative", "media"] },
      { name: "DJ and Entertainment", desc: "DJ and event entertainment", tags: ["music", "booking"] },
      { name: "Personal Trainer", desc: "Personal fitness training", tags: ["fitness", "booking"] },
      { name: "Life Coach", desc: "Life coaching practice", tags: ["wellness", "booking"] },
      { name: "Nutritionist", desc: "Nutrition consulting", tags: ["healthcare", "booking"] },
      { name: "Therapist Practice", desc: "Therapy and counseling", tags: ["healthcare", "booking"] },
      { name: "Chiropractor", desc: "Chiropractic care practice", tags: ["healthcare"] },
      { name: "Physical Therapy", desc: "Physical therapy clinic", tags: ["healthcare", "fitness"] },
      { name: "Optometrist", desc: "Eye care practice", tags: ["healthcare"] },
      { name: "Pharmacy", desc: "Local pharmacy", tags: ["healthcare", "e-commerce"] },
      { name: "Solar Energy", desc: "Solar panel installation", tags: ["startup"] },
      { name: "EV Charging", desc: "Electric vehicle charging network", tags: ["startup", "iot"] },
      { name: "Smart Home", desc: "Smart home automation", tags: ["iot"] },
      { name: "3D Printing Service", desc: "3D printing and prototyping", tags: ["creative", "e-commerce"] },
      { name: "Podcast Hosting", desc: "Podcast hosting platform", tags: ["podcast", "saas"] },
      { name: "Online Tutoring", desc: "Virtual tutoring platform", tags: ["education", "saas"] },
      { name: "Language School", desc: "Language learning school", tags: ["education"] },
      { name: "Coding Bootcamp", desc: "Software development bootcamp", tags: ["education", "developer"] },
      { name: "Music School", desc: "Music instruction academy", tags: ["music", "education"] },
      { name: "Art School", desc: "Art and design school", tags: ["creative", "education"] },
      { name: "Cooking Class", desc: "Culinary instruction", tags: ["food", "education"] },
      { name: "Wine Tasting Tour", desc: "Wine tour operator", tags: ["food", "travel"] },
      { name: "Brewery Tour", desc: "Craft brewery tour company", tags: ["food", "travel"] },
      { name: "Food Delivery App", desc: "Food delivery service", tags: ["food", "mobile-app"] },
      { name: "Grocery Delivery", desc: "Online grocery service", tags: ["food", "e-commerce"] },
      { name: "Farm Box CSA", desc: "Community supported agriculture", tags: ["food", "subscription"] },
      { name: "Dog Walking", desc: "Dog walking and pet sitting", tags: ["booking", "mobile-app"] },
      { name: "House Sitting", desc: "House and pet sitting", tags: ["booking", "community"] },
      { name: "Babysitting", desc: "Babysitting and nanny service", tags: ["booking"] },
      { name: "Elder Care", desc: "Senior care service", tags: ["healthcare", "booking"] },
      { name: "Home Inspection", desc: "Home inspection service", tags: ["real-estate"] },
      { name: "Interior Design", desc: "Interior design studio", tags: ["creative", "portfolio"] },
      { name: "Landscape Design", desc: "Landscape architecture", tags: ["creative", "portfolio"] },
    ]),
  );

  // ── E-Commerce Stores ──────────────────────────────────────
  all.push(
    ...ecommercePrompts([
      { name: "Organic Skincare", niche: "Natural and organic skincare products", tags: ["wellness", "landing-page"] },
      { name: "Gourmet Chocolate", niche: "Artisan chocolate and confections", tags: ["food"] },
      { name: "Specialty Tea", niche: "Premium loose-leaf tea", tags: ["food"] },
      { name: "Craft Beer", niche: "Craft beer and brewery merchandise", tags: ["food"] },
      { name: "Artisan Candle", niche: "Handmade candles and home fragrance", tags: ["creative"] },
      { name: "Indoor Plants", niche: "Houseplants and planters", tags: ["landing-page"] },
      { name: "Vintage Vinyl", niche: "Vinyl records and turntable accessories", tags: ["music"] },
      { name: "Board Game", niche: "Board games and tabletop gaming", tags: ["game"] },
      { name: "Outdoor Gear", niche: "Camping and hiking equipment", tags: ["travel"] },
      { name: "Cycling Accessories", niche: "Bicycle parts and cycling gear", tags: ["fitness"] },
      { name: "Yoga Supplies", niche: "Yoga mats, blocks, and accessories", tags: ["fitness", "wellness"] },
      { name: "Running Gear", niche: "Running shoes and athletic wear", tags: ["fitness"] },
      { name: "Kids Clothing", niche: "Children's clothing and accessories", tags: ["shopping"] },
      { name: "Maternity Wear", niche: "Maternity and nursing clothing", tags: ["healthcare", "shopping"] },
      { name: "Sustainable Fashion", niche: "Eco-friendly clothing and accessories", tags: ["creative", "shopping"] },
      { name: "Sneaker Resale", niche: "Sneaker marketplace and resale", tags: ["marketplace", "shopping"] },
      { name: "Watch Collection", niche: "Luxury and vintage watches", tags: ["marketplace"] },
      { name: "Eyewear", niche: "Prescription and fashion eyewear", tags: ["healthcare"] },
      { name: "Home Decor", niche: "Modern home decor and furnishings", tags: ["creative"] },
      { name: "Kitchen Gadgets", niche: "Innovative kitchen tools and appliances", tags: ["food"] },
      { name: "Art Prints", niche: "Limited edition art prints and posters", tags: ["creative", "gallery"] },
      { name: "Photography Prints", niche: "Fine art photography prints", tags: ["photography", "gallery"] },
      { name: "Stationery", niche: "Premium stationery and writing supplies", tags: ["creative"] },
      { name: "Musical Instruments", niche: "Guitars, keyboards, and music gear", tags: ["music"] },
      { name: "DJ Equipment", niche: "DJ controllers, mixers, and accessories", tags: ["music"] },
      { name: "Camera Gear", niche: "Cameras, lenses, and photography equipment", tags: ["photography"] },
      { name: "Drone", niche: "Consumer and professional drones", tags: ["iot"] },
      { name: "Smart Wearable", niche: "Smartwatches and fitness trackers", tags: ["iot", "fitness"] },
      { name: "Home Security", niche: "Smart home security devices", tags: ["iot", "security"] },
      { name: "Baby Products", niche: "Baby gear, toys, and nursery items", tags: ["shopping"] },
      { name: "Pet Toys", niche: "Dog and cat toys and accessories", tags: ["shopping"] },
      { name: "Supplement", niche: "Vitamins, supplements, and health products", tags: ["healthcare", "wellness"] },
      { name: "Essential Oils", niche: "Aromatherapy and essential oils", tags: ["wellness"] },
      { name: "Herbal Remedy", niche: "Natural herbal health products", tags: ["healthcare", "wellness"] },
      { name: "Eco Cleaning", niche: "Eco-friendly cleaning products", tags: ["subscription"] },
      { name: "Craft Supplies", niche: "Art and craft supplies marketplace", tags: ["creative", "marketplace"] },
      { name: "Fabric and Sewing", niche: "Fabrics, patterns, and sewing supplies", tags: ["creative"] },
      { name: "3D Printing Filament", niche: "3D printer filaments and accessories", tags: ["developer"] },
      { name: "Electronics Component", niche: "Electronic parts and maker supplies", tags: ["developer", "iot"] },
      { name: "Mechanical Keyboard", niche: "Custom mechanical keyboards and keycaps", tags: ["developer"] },
    ]),
  );

  // ── Games ──────────────────────────────────────────────────
  all.push(
    ...gamePrompts([
      { name: "Tower Stacker", desc: "Stack blocks as high as possible with timing precision", tags: ["casual", "canvas", "arcade"] },
      { name: "Color Match Blitz", desc: "Match falling colored tiles before they reach the bottom", tags: ["casual", "arcade", "canvas"] },
      { name: "Math Challenge", desc: "Solve arithmetic problems against a timer", tags: ["education", "casual", "quiz"] },
      { name: "Geography Quiz Globe", desc: "Identify countries and capitals on an interactive map", tags: ["education", "quiz", "interactive"] },
      { name: "Reaction Speed Test", desc: "Test reaction time by clicking when the screen changes color", tags: ["casual", "arcade"] },
      { name: "Pixel Art Painter", desc: "Create pixel art on a grid canvas with color palette", tags: ["creative", "canvas", "casual"] },
      { name: "Word Scramble", desc: "Unscramble letters to form words before time runs out", tags: ["puzzle", "casual", "education"] },
      { name: "Number Sequence Puzzle", desc: "Find the pattern and complete number sequences", tags: ["puzzle", "education", "casual"] },
      { name: "Emoji Memory Cards", desc: "Match pairs of emoji cards in a memory game", tags: ["casual", "puzzle"] },
      { name: "Maze Generator and Solver", desc: "Generate random mazes and solve them with arrow keys", tags: ["puzzle", "canvas", "interactive"] },
      { name: "Simon Says Pattern Game", desc: "Repeat increasingly complex color and sound patterns", tags: ["casual", "arcade", "classic"] },
      { name: "Rock Paper Scissors Battle", desc: "Play rock-paper-scissors with win streaks and stats", tags: ["casual", "classic", "social"] },
      { name: "Tic Tac Toe with AI", desc: "Classic tic-tac-toe with minimax AI opponent", tags: ["classic", "casual", "canvas"] },
      { name: "Card War Battle", desc: "Simple card battle game comparing values with war rules", tags: ["classic", "casual", "canvas"] },
      { name: "Dice Rolling Simulator", desc: "Roll virtual dice with physics animation and statistics", tags: ["casual", "canvas", "interactive"] },
      { name: "Coin Flip Decision Maker", desc: "Animated coin flip with history and statistics", tags: ["casual", "interactive", "utility"] },
      { name: "Spot the Difference", desc: "Find differences between two similar images", tags: ["puzzle", "casual", "canvas"] },
      { name: "Jigsaw Puzzle Player", desc: "Assemble jigsaw puzzles from uploaded images", tags: ["puzzle", "canvas", "casual"] },
      { name: "Battleship Naval Game", desc: "Classic battleship grid game against AI opponent", tags: ["classic", "canvas", "arcade"] },
      { name: "Four in a Row 3D", desc: "Connect four with 3D perspective and gravity physics", tags: ["classic", "canvas", "puzzle"] },
      { name: "Hangman Categories", desc: "Hangman with themed word categories and difficulty levels", tags: ["classic", "casual", "education"] },
      { name: "Boggle Word Finder", desc: "Find words in a grid of scrambled letters", tags: ["puzzle", "casual", "education"] },
      { name: "Anagram Solver Game", desc: "Rearrange letters to find all possible words", tags: ["puzzle", "education", "casual"] },
      { name: "Speed Typing Race", desc: "Race against time typing displayed sentences accurately", tags: ["casual", "education", "arcade"] },
      { name: "Rhythm Button Masher", desc: "Hit buttons in sync with visual beat indicators", tags: ["arcade", "casual", "music"] },
      { name: "Brick Builder Sandbox", desc: "Free-form building with stackable colored bricks", tags: ["creative", "canvas", "casual"] },
      { name: "Virtual Drumkit", desc: "Play drums with keyboard or touch with sound samples", tags: ["music", "interactive", "casual"] },
      { name: "Virtual Piano Keyboard", desc: "Play piano with keyboard mapping and recording", tags: ["music", "interactive", "casual"] },
      { name: "Guitar Chord Trainer", desc: "Learn guitar chords with visual diagrams and audio", tags: ["music", "education", "interactive"] },
      { name: "Constellation Finder", desc: "Identify star constellations in a night sky simulation", tags: ["education", "canvas", "interactive"] },
      { name: "Periodic Table Explorer", desc: "Interactive periodic table with element details and quizzes", tags: ["education", "interactive", "quiz"] },
      { name: "Flag Quiz Challenge", desc: "Identify country flags with timed rounds and scoring", tags: ["education", "quiz", "casual"] },
      { name: "Capital Cities Quiz", desc: "Match countries to their capital cities", tags: ["education", "quiz", "casual"] },
      { name: "Historical Timeline Game", desc: "Order historical events chronologically on a timeline", tags: ["education", "puzzle", "interactive"] },
      { name: "Code Breaker Cipher", desc: "Decode encrypted messages using substitution ciphers", tags: ["puzzle", "education", "developer"] },
      { name: "Escape Room Puzzle", desc: "Solve interconnected puzzles to escape a virtual room", tags: ["puzzle", "interactive", "canvas"] },
      { name: "Treasure Hunt Map", desc: "Follow clues on an interactive map to find treasure", tags: ["canvas", "interactive", "casual"] },
      { name: "Racing Obstacle Course", desc: "Navigate a car through procedural obstacle courses", tags: ["arcade", "canvas", "casual"] },
      { name: "Fruit Ninja Slicer", desc: "Slice flying fruits with swipe gestures while avoiding bombs", tags: ["arcade", "canvas", "casual"] },
      { name: "Balloon Pop Shooter", desc: "Pop rising balloons with precision clicks before they escape", tags: ["arcade", "canvas", "casual"] },
    ]),
  );

  // ── CRM Variants ───────────────────────────────────────────
  all.push(
    ...crudAppPrompts([
      { name: "Photography Client", fields: "name, event, date, package, payment status", tags: ["crm", "photography", "booking"] },
      { name: "Music Student", fields: "name, instrument, level, schedule, payment", tags: ["crm", "music", "education"] },
      { name: "Gym Member", fields: "name, plan, start date, check-ins, billing", tags: ["crm", "fitness"] },
      { name: "Yoga Student", fields: "name, class type, package, attendance", tags: ["crm", "wellness", "fitness"] },
      { name: "Salon Client", fields: "name, services, preferences, appointments, spend", tags: ["crm", "booking"] },
      { name: "Dental Patient", fields: "name, last visit, treatments, insurance, next appointment", tags: ["crm", "healthcare", "booking"] },
      { name: "Therapy Client", fields: "name, sessions, therapist, goals, notes", tags: ["crm", "healthcare"] },
      { name: "Real Estate Lead", fields: "name, budget, property type, area, status", tags: ["crm", "real-estate"] },
      { name: "Insurance Policy", fields: "client, policy type, premium, coverage, renewal date", tags: ["crm", "finance"] },
      { name: "Nonprofit Volunteer", fields: "name, skills, availability, hours logged, events", tags: ["crm", "community"] },
      { name: "Church Member", fields: "name, small group, giving history, volunteer roles", tags: ["crm", "community"] },
      { name: "Student Enrollment", fields: "name, grade, courses, GPA, attendance", tags: ["crm", "education"] },
      { name: "Franchise Location", fields: "name, location, owner, revenue, compliance score", tags: ["crm", "dashboard"] },
      { name: "Supplier", fields: "name, category, lead time, quality rating, contracts", tags: ["crm", "inventory"] },
      { name: "Vendor Payment", fields: "vendor, invoice, amount, due date, status", tags: ["crm", "finance"] },
      { name: "Event Attendee", fields: "name, event, ticket type, check-in status, dietary", tags: ["crm", "conference", "booking"] },
      { name: "Podcast Guest", fields: "name, topic, recording date, episode, social links", tags: ["crm", "podcast", "content"] },
      { name: "Influencer Contact", fields: "name, platform, followers, niche, collaboration status", tags: ["crm", "marketing", "social"] },
      { name: "Press Contact", fields: "name, outlet, beat, pitch history, relationship", tags: ["crm", "agency", "marketing"] },
      { name: "Affiliate Partner", fields: "name, code, clicks, conversions, commission", tags: ["crm", "marketing", "conversion"] },
      { name: "Tenant Lease", fields: "tenant, unit, rent, lease end, maintenance requests", tags: ["crm", "real-estate"] },
      { name: "Vehicle Fleet", fields: "vehicle, mileage, service date, driver, insurance", tags: ["crm", "dashboard"] },
      { name: "Equipment Maintenance", fields: "equipment, last service, next due, technician, status", tags: ["crm", "internal-tool", "inventory"] },
      { name: "Course Enrollment", fields: "student, course, progress, grade, completion date", tags: ["crm", "education"] },
      { name: "Coaching Client", fields: "name, goals, sessions completed, progress notes", tags: ["crm", "wellness", "booking"] },
    ]),
  );

  // ── Chatbot Variants ───────────────────────────────────────
  all.push(
    ...chatbotPrompts([
      { name: "Travel Planning", domain: "trip planning and destination research", tags: ["travel"] },
      { name: "Recipe Suggestion", domain: "recipe discovery based on ingredients", tags: ["food"] },
      { name: "Fashion Styling", domain: "outfit recommendations and styling advice", tags: ["shopping", "creative"] },
      { name: "Home Renovation", domain: "home improvement advice and estimates", tags: ["real-estate"] },
      { name: "Car Buying", domain: "vehicle comparison and purchasing guidance", tags: ["e-commerce"] },
      { name: "Insurance Quote", domain: "insurance comparison and quote generation", tags: ["finance"] },
      { name: "Tax Filing", domain: "tax preparation guidance and deduction finding", tags: ["finance"] },
      { name: "Legal FAQ", domain: "common legal questions and document guidance", tags: ["content"] },
      { name: "Pet Health", domain: "pet symptom checking and care advice", tags: ["healthcare"] },
      { name: "Plant Care", domain: "houseplant identification and care instructions", tags: ["education"] },
      { name: "Wine Pairing", domain: "wine selection and food pairing recommendations", tags: ["food"] },
      { name: "Cocktail Mixing", domain: "cocktail recipe suggestions based on available spirits", tags: ["food"] },
      { name: "Music Discovery", domain: "music recommendations based on taste profile", tags: ["music"] },
      { name: "Book Recommendation", domain: "book suggestions based on reading preferences", tags: ["content", "education"] },
      { name: "Movie and Show", domain: "movie and TV show recommendations with reviews", tags: ["media", "content"] },
      { name: "Workout Planning", domain: "personalized exercise routines and form guidance", tags: ["fitness"] },
      { name: "Meditation Guide", domain: "guided meditation and mindfulness exercises", tags: ["wellness"] },
      { name: "Sleep Coaching", domain: "sleep improvement tips and habit tracking", tags: ["wellness", "healthcare"] },
      { name: "Nutrition Advice", domain: "dietary guidance and meal macro calculation", tags: ["food", "healthcare"] },
      { name: "Career Coaching", domain: "career path guidance and skill assessment", tags: ["education", "productivity"] },
      { name: "Language Tutor", domain: "conversational language learning practice", tags: ["education"] },
      { name: "Math Homework", domain: "step-by-step math problem solving", tags: ["education"] },
      { name: "Science Explainer", domain: "explaining scientific concepts in simple terms", tags: ["education"] },
      { name: "History Explorer", domain: "historical event exploration and discussion", tags: ["education", "content"] },
      { name: "Creative Writing", domain: "story prompts, character development, and writing feedback", tags: ["creative", "content"] },
      { name: "Resume Review", domain: "resume feedback and optimization suggestions", tags: ["productivity"] },
      { name: "Cover Letter", domain: "personalized cover letter generation", tags: ["productivity"] },
      { name: "Email Drafting", domain: "professional email composition and tone adjustment", tags: ["email", "productivity"] },
      { name: "Meeting Summary", domain: "meeting notes structuring and action item extraction", tags: ["productivity"] },
      { name: "Code Explanation", domain: "explaining code snippets in plain language", tags: ["developer", "developer-tools"] },
      { name: "SQL Query", domain: "natural language to SQL translation and optimization", tags: ["developer", "developer-tools"] },
      { name: "Regex Builder", domain: "creating and testing regular expressions from descriptions", tags: ["developer", "developer-tools"] },
      { name: "Git Help", domain: "git command guidance and conflict resolution", tags: ["developer", "developer-tools"] },
      { name: "Docker Help", domain: "Docker and container troubleshooting assistance", tags: ["devops", "developer"] },
      { name: "AWS Guide", domain: "AWS service selection and configuration guidance", tags: ["devops", "developer"] },
      { name: "Accessibility Check", domain: "WCAG compliance checking and fix suggestions", tags: ["developer", "design-system"] },
      { name: "Color Scheme", domain: "color palette generation and accessibility checking", tags: ["designer", "creative"] },
      { name: "Typography Advisor", domain: "font pairing and typography guidance", tags: ["designer", "creative"] },
      { name: "UX Review", domain: "user experience analysis and improvement suggestions", tags: ["designer", "analytics"] },
      { name: "Marketing Copy", domain: "marketing copywriting and headline generation", tags: ["marketing", "content"] },
      { name: "Social Media Reply", domain: "crafting social media responses and engagement", tags: ["social", "marketing"] },
      { name: "Customer Support", domain: "handling support tickets with empathetic responses", tags: ["support", "saas"] },
      { name: "Product Feedback", domain: "analyzing product feedback and extracting themes", tags: ["analytics", "saas"] },
      { name: "Contract Review", domain: "contract clause analysis and risk flagging", tags: ["finance"] },
      { name: "Grant Writing", domain: "grant application drafting and formatting", tags: ["content"] },
      { name: "Newsletter Draft", domain: "newsletter content generation and formatting", tags: ["newsletter", "email"] },
      { name: "Podcast Script", domain: "podcast episode scripting and show notes", tags: ["podcast", "content"] },
      { name: "Video Script", domain: "video script writing with scene breakdowns", tags: ["media", "creative"] },
      { name: "Blog Post Draft", domain: "blog article generation with SEO optimization", tags: ["blog", "seo"] },
      { name: "Real Estate Listing", domain: "property listing description generation", tags: ["real-estate", "content"] },
    ]),
  );

  // ── Tools and Converters ───────────────────────────────────
  all.push(
    ...toolPrompts([
      { name: "JSON Formatter and Validator", desc: "Format, minify, and validate JSON with tree view.", tags: ["developer-tools", "converter", "dev-tools"] },
      { name: "XML to JSON Converter", desc: "Convert XML to JSON and back with attribute handling.", tags: ["converter", "developer-tools", "dev-tools"] },
      { name: "HTML to Markdown Converter", desc: "Convert HTML pages to clean Markdown.", tags: ["converter", "developer-tools", "content"] },
      { name: "SQL Formatter", desc: "Format and beautify SQL queries with keyword highlighting.", tags: ["developer-tools", "dev-tools", "developer"] },
      { name: "CSS Minifier and Formatter", desc: "Minify or beautify CSS with vendor prefix handling.", tags: ["developer-tools", "dev-tools", "converter"] },
      { name: "JavaScript Minifier", desc: "Minify JavaScript with variable renaming options.", tags: ["developer-tools", "dev-tools", "converter"] },
      { name: "Lorem Ipsum Generator", desc: "Generate placeholder text in various formats and lengths.", tags: ["developer-tools", "content", "utility"] },
      { name: "UUID Generator", desc: "Generate v4 UUIDs with bulk generation and copy support.", tags: ["developer-tools", "utility", "dev-tools"] },
      { name: "QR Code Generator", desc: "Generate QR codes from URLs, text, or contact cards.", tags: ["utility", "mobile-app", "converter"] },
      { name: "Barcode Generator", desc: "Generate barcodes in EAN, UPC, Code 128 formats.", tags: ["utility", "e-commerce", "inventory"] },
      { name: "Color Blindness Simulator", desc: "Preview designs through different color vision deficiencies.", tags: ["designer", "design-system", "debugging"] },
      { name: "Aspect Ratio Calculator", desc: "Calculate and convert between image and video aspect ratios.", tags: ["designer", "media", "converter"] },
      { name: "Gradient CSS Generator", desc: "Create CSS gradients with visual angle and stop controls.", tags: ["designer", "dev-tools", "converter"] },
      { name: "Box Shadow Generator", desc: "Design CSS box shadows with visual controls and code output.", tags: ["designer", "dev-tools", "components"] },
      { name: "Border Radius Previewer", desc: "Preview and generate CSS border-radius with visual editor.", tags: ["designer", "dev-tools", "components"] },
      { name: "Favicon Generator", desc: "Generate favicons in all sizes from a single image.", tags: ["designer", "converter", "utility"] },
      { name: "OG Image Preview", desc: "Preview Open Graph and Twitter card meta images.", tags: ["seo", "marketing", "developer-tools"] },
      { name: "Meta Tag Generator", desc: "Generate HTML meta tags for SEO and social sharing.", tags: ["seo", "developer-tools", "marketing"] },
      { name: "Robots.txt Generator", desc: "Build robots.txt files with directive editor and preview.", tags: ["seo", "developer-tools", "utility"] },
      { name: "Sitemap Generator", desc: "Generate XML sitemaps from URL lists with priority and frequency.", tags: ["seo", "developer-tools", "utility"] },
      { name: "htaccess Generator", desc: "Build Apache .htaccess rules for redirects and caching.", tags: ["developer-tools", "dev-tools", "utility"] },
      { name: "Nginx Config Generator", desc: "Build Nginx server blocks for common configurations.", tags: ["devops", "developer-tools", "dev-tools"] },
      { name: "Docker Compose Builder", desc: "Visual Docker Compose file builder with service templates.", tags: ["devops", "developer-tools", "dev-tools"] },
      { name: "GitHub Profile README", desc: "Generate styled GitHub profile READMEs with widgets.", tags: ["developer", "portfolio", "developer-tools"] },
      { name: "Markdown Table Generator", desc: "Create Markdown tables with GUI and paste-from-spreadsheet.", tags: ["developer-tools", "content", "converter"] },
      { name: "Diff Checker", desc: "Compare two text blocks and highlight differences.", tags: ["developer-tools", "dev-tools", "debugging"] },
      { name: "Character Counter", desc: "Count characters, words, sentences with readability scores.", tags: ["content", "seo", "utility"] },
      { name: "Text to Speech Preview", desc: "Preview text-to-speech with voice and speed controls.", tags: ["utility", "content", "interactive"] },
      { name: "Epoch Timestamp Converter", desc: "Convert between Unix timestamps and human dates.", tags: ["developer-tools", "converter", "utility"] },
      { name: "IP Address Lookup", desc: "Look up IP address geolocation and network details.", tags: ["developer-tools", "security", "utility"] },
      { name: "DNS Record Checker", desc: "Query and display DNS records for any domain.", tags: ["developer-tools", "security", "devops"] },
      { name: "SSL Certificate Checker", desc: "Check SSL certificate validity and chain details.", tags: ["security", "developer-tools", "devops"] },
      { name: "Mortgage Calculator", desc: "Calculate monthly payments with amortization schedule.", tags: ["finance", "real-estate", "calculator"] },
      { name: "Compound Interest Calculator", desc: "Calculate compound interest with contribution schedule.", tags: ["finance", "calculator", "utility"] },
      { name: "BMI Calculator", desc: "Calculate BMI with health range visualization.", tags: ["healthcare", "fitness", "calculator"] },
      { name: "Calorie Calculator", desc: "Estimate daily calorie needs based on activity and goals.", tags: ["fitness", "healthcare", "calculator"] },
      { name: "Tip Calculator", desc: "Split bills and calculate tips for groups.", tags: ["utility", "calculator", "mobile-app"] },
      { name: "Pomodoro Timer", desc: "Customizable Pomodoro timer with session tracking.", tags: ["productivity", "utility"] },
      { name: "Stopwatch and Lap Timer", desc: "Precision stopwatch with lap recording and export.", tags: ["utility", "fitness"] },
      { name: "Countdown Timer Creator", desc: "Create sharable countdown timers for events.", tags: ["utility", "conversion", "landing-page"] },
    ]),
  );

  // ── Portfolios ─────────────────────────────────────────────
  all.push(
    ...portfolioPrompts([
      { name: "Graphic Designer", specialty: "Graphic design and branding", tags: ["designer", "creative"] },
      { name: "UI/UX Designer", specialty: "Interface and experience design", tags: ["designer", "creative"] },
      { name: "Illustrator", specialty: "Digital illustration and concept art", tags: ["creative", "gallery"] },
      { name: "3D Artist", specialty: "3D modeling and rendering", tags: ["creative", "gallery"] },
      { name: "Game Developer", specialty: "Game development and design", tags: ["developer", "game"] },
      { name: "Mobile Developer", specialty: "iOS and Android app development", tags: ["developer", "mobile-app"] },
      { name: "Full Stack Developer", specialty: "Full-stack web development", tags: ["developer"] },
      { name: "DevOps Engineer", specialty: "Infrastructure and deployment automation", tags: ["developer", "devops"] },
      { name: "Data Engineer", specialty: "Data pipeline and analytics engineering", tags: ["developer", "analytics"] },
      { name: "Machine Learning Engineer", specialty: "ML model development and deployment", tags: ["developer", "ai-chat"] },
      { name: "Cybersecurity Analyst", specialty: "Security auditing and penetration testing", tags: ["developer", "security"] },
      { name: "Technical Writer", specialty: "Technical documentation and API guides", tags: ["content", "developer"] },
      { name: "Copywriter", specialty: "Marketing copywriting and brand voice", tags: ["content", "marketing"] },
      { name: "Content Strategist", specialty: "Content strategy and editorial planning", tags: ["content", "marketing"] },
      { name: "Social Media Manager", specialty: "Social media strategy and content creation", tags: ["social", "marketing"] },
      { name: "SEO Specialist", specialty: "Search engine optimization and analytics", tags: ["seo", "marketing"] },
      { name: "Product Manager", specialty: "Product strategy and roadmap planning", tags: ["saas", "startup"] },
      { name: "Filmmaker", specialty: "Film directing and cinematography", tags: ["media", "creative"] },
      { name: "Animator", specialty: "2D and 3D animation", tags: ["creative", "media"] },
      { name: "Voice Actor", specialty: "Voice acting and audio production", tags: ["media", "podcast"] },
      { name: "DJ and Producer", specialty: "Music production and DJ performances", tags: ["music", "creative"] },
      { name: "Wedding Photographer", specialty: "Wedding and event photography", tags: ["photography", "booking"] },
      { name: "Food Photographer", specialty: "Food and product photography", tags: ["photography", "food"] },
      { name: "Fashion Designer", specialty: "Fashion design and collection showcase", tags: ["creative", "shopping"] },
      { name: "Interior Designer", specialty: "Interior design and space planning", tags: ["creative", "real-estate"] },
      { name: "Landscape Architect", specialty: "Landscape design and urban planning", tags: ["creative", "real-estate"] },
      { name: "Tattoo Artist", specialty: "Tattoo design and body art", tags: ["creative", "gallery", "booking"] },
      { name: "Jewelry Designer", specialty: "Handcrafted jewelry design", tags: ["creative", "e-commerce"] },
      { name: "Ceramicist", specialty: "Ceramic art and pottery", tags: ["creative", "gallery"] },
      { name: "Woodworker", specialty: "Custom woodworking and furniture", tags: ["creative", "e-commerce"] },
    ]),
  );

  // ── Booking Services ───────────────────────────────────────
  all.push(
    ...bookingPrompts([
      { name: "Tennis Court", type: "tennis court and racquet sport facility", tags: ["fitness", "community"] },
      { name: "Swimming Pool Lane", type: "swimming pool lane", tags: ["fitness"] },
      { name: "Basketball Court", type: "basketball court", tags: ["fitness", "community"] },
      { name: "Golf Tee Time", type: "golf tee time", tags: ["fitness"] },
      { name: "Bowling Lane", type: "bowling alley lane", tags: ["game", "social"] },
      { name: "Music Rehearsal Room", type: "music rehearsal studio", tags: ["music"] },
      { name: "Recording Studio", type: "audio recording studio", tags: ["music", "creative"] },
      { name: "Photography Studio", type: "photography studio", tags: ["photography", "creative"] },
      { name: "Co-Working Desk", type: "co-working desk and meeting room", tags: ["startup", "productivity"] },
      { name: "Conference Room", type: "corporate conference room", tags: ["conference", "internal-tool"] },
      { name: "Event Venue", type: "event and party venue", tags: ["conference", "social"] },
      { name: "Food Truck Spot", type: "food truck parking spot", tags: ["food", "marketplace"] },
      { name: "Camping Site", type: "campsite and RV spot", tags: ["travel"] },
      { name: "Boat Slip Marina", type: "marina boat slip", tags: ["travel"] },
      { name: "Ski Lift Pass", type: "ski resort lift pass", tags: ["travel", "fitness"] },
      { name: "Spa Treatment", type: "spa and wellness treatment", tags: ["wellness"] },
      { name: "Massage Therapy", type: "massage therapy session", tags: ["wellness", "healthcare"] },
      { name: "Acupuncture Session", type: "acupuncture treatment", tags: ["healthcare", "wellness"] },
      { name: "Dog Training Class", type: "dog training and obedience class", tags: ["education"] },
      { name: "Art Class Workshop", type: "art class and workshop", tags: ["education", "creative"] },
      { name: "Cooking Class Session", type: "cooking class", tags: ["food", "education"] },
      { name: "Wine Tasting Event", type: "wine tasting and pairing event", tags: ["food", "social"] },
      { name: "Theater Seat", type: "theater and performing arts seat", tags: ["social", "e-commerce"] },
      { name: "Cinema Ticket", type: "movie theater ticket", tags: ["social", "e-commerce"] },
      { name: "Museum Tour", type: "museum guided tour", tags: ["travel", "education"] },
    ]),
  );

  // ── Marketplaces ───────────────────────────────────────────
  all.push(
    ...marketplacePrompts([
      { name: "Local Services", items: "local home services and repairs", tags: ["booking", "community"] },
      { name: "Tutoring", items: "tutoring and academic help", tags: ["education", "booking"] },
      { name: "Freelance Design", items: "design and creative services", tags: ["creative", "agency"] },
      { name: "Used Cars", items: "used vehicles and auto parts", tags: ["shopping"] },
      { name: "Used Books", items: "secondhand books and textbooks", tags: ["education", "community"] },
      { name: "Tickets Resale", items: "event tickets and resale", tags: ["social", "e-commerce"] },
      { name: "Rental Equipment", items: "equipment and tool rentals", tags: ["booking", "inventory"] },
      { name: "Real Estate Rental", items: "apartment and house rentals", tags: ["real-estate"] },
      { name: "Coworking Space", items: "coworking desks and offices", tags: ["startup", "booking"] },
      { name: "Wedding Vendors", items: "wedding services and vendors", tags: ["booking", "agency"] },
      { name: "Pet Adoption", items: "pet adoption and fostering", tags: ["community", "social"] },
      { name: "Plant Exchange", items: "plant swaps and garden supplies", tags: ["community"] },
      { name: "Art and Prints", items: "original art and limited prints", tags: ["creative", "gallery"] },
      { name: "Music Gear Swap", items: "used musical instruments and gear", tags: ["music"] },
      { name: "Camera Gear Swap", items: "used photography equipment", tags: ["photography"] },
      { name: "Sports Equipment", items: "new and used sports equipment", tags: ["fitness"] },
      { name: "Baby and Kids", items: "children's items and baby gear", tags: ["shopping", "community"] },
      { name: "Vintage Clothing", items: "vintage and retro clothing", tags: ["shopping", "creative"] },
      { name: "Handmade Crafts", items: "handmade crafts and artisan goods", tags: ["creative"] },
      { name: "Food Producer", items: "artisan food and farmer products", tags: ["food", "community"] },
    ]),
  );

  // end legacy block */

  return all.map(finalize);
}

/**
 * Apply the scaffold default and inject the `scaffold-*` mirror tag.
 * Called inside generateAll so every consumer (script entry, census,
 * future seed driver) sees fully-finalized Prompts.
 */
const VALID_SCAFFOLD_IDS: readonly ScaffoldId[] = [
  'vanilla',
  'svelte',
  'next',
  'react',
  'chatbot',
];

function finalize(p: GeneratorPrompt): Prompt {
  const scaffold: ScaffoldId = p.scaffold ?? 'next';
  if (!VALID_SCAFFOLD_IDS.includes(scaffold)) {
    throw new Error(
      `generate-prompts: prompt "${p.title}" has invalid scaffold "${scaffold}" — ` +
        `must be one of ${VALID_SCAFFOLD_IDS.join(', ')}`,
    );
  }
  if (!p.title || p.title.trim().length === 0) {
    throw new Error('generate-prompts: prompt with empty title detected');
  }
  if (!Array.isArray(p.tags)) {
    throw new Error(`generate-prompts: prompt "${p.title}" has non-array tags`);
  }
  const scaffoldTag = `scaffold-${scaffold}`;
  const tags = p.tags.includes(scaffoldTag) ? p.tags : [...p.tags, scaffoldTag];
  return { ...p, scaffold, tags };
}

// ─── Output ──────────────────────────────────────────────────────

/**
 * Run as an entry point: dedupe by title and emit JS-array entries on stdout.
 * Skipped when this module is imported (e.g. by check-category-floors.ts),
 * so importers can call `generateAll()` without triggering a stdout dump.
 */
function main(): void {
  const prompts = generateAll();
  const seen = new Set<string>();
  const unique = prompts.filter((p) => {
    if (seen.has(p.title)) return false;
    seen.add(p.title);
    return true;
  });

  for (const p of unique) {
    const tagsStr = p.tags.map((t) => `"${t}"`).join(", ");
    console.log(`  {`);
    console.log(`    title: "${p.title}",`);
    console.log(`    description: "${p.description.replace(/"/g, '\\"')}",`);
    console.log(`    tags: [${tagsStr}],`);
    console.log(`    scaffold: "${p.scaffold}",`);
    console.log(`    content: \`${p.content.replace(/`/g, "\\`")}\`,`);
    console.log(`  },`);
  }

  process.stderr.write(`Generated ${unique.length} unique prompts\n`);
}

if (process.argv[1] && /generate-prompts(\.ts|\.js)?$/.test(process.argv[1])) {
  main();
}
