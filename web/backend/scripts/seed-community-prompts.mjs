#!/usr/bin/env node
/**
 * Seed the community prompt library with diverse, high-quality prompts.
 *
 * Usage:
 *   node backend/scripts/seed-community-prompts.mjs
 *
 * Requires CONVEX_URL (or NEXT_PUBLIC_CONVEX_URL) and
 * CONVEX_SELF_HOSTED_ADMIN_KEY in the environment.
 * Uses the `prompts.seed` mutation which upserts by title — safe to re-run.
 */

import { ConvexHttpClient } from 'convex/browser';
import { internal } from '../convex/_generated/api.js';

const CONVEX_URL =
  process.env.CONVEX_URL ||
  process.env.NEXT_PUBLIC_CONVEX_URL ||
  'http://127.0.0.1:3232';

const ADMIN_KEY = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
if (!ADMIN_KEY) {
  console.error(
    'CONVEX_SELF_HOSTED_ADMIN_KEY is required: prompts.seed is an internalMutation ' +
      'and is not reachable from an unauthenticated client.',
  );
  process.exit(1);
}

const client = new ConvexHttpClient(CONVEX_URL);
client.setAdminAuth(ADMIN_KEY);

const PROMPTS = [
  // ── Landing Pages ─────────────────────────────────────────────
  {
    title: 'SaaS Product Landing Page',
    description: 'Conversion-focused SaaS landing with hero, features, pricing, and CTA',
    tags: ['landing-page', 'saas', 'marketing'],
    content: `Build a modern SaaS product landing page with these sections:

- Hero: bold headline, subheadline, email capture form, and a product screenshot/mockup area
- Social proof bar: "Trusted by 2,000+ teams" with placeholder company logos
- Features grid: 6 features with icons, titles, and short descriptions in a 3-column layout
- Pricing table: 3 tiers (Free, Pro, Enterprise) with feature comparison, monthly/annual toggle
- Testimonials: 3 cards with avatar, name, role, company, and quote
- FAQ accordion: 6 common questions
- CTA footer: dark background, compelling headline, and sign-up button

Design: Clean and professional. Use a blue-to-indigo gradient for CTAs. Light background with subtle grid pattern. Smooth scroll between sections. Mobile-responsive with hamburger nav.`,
  },
  {
    title: 'Personal Portfolio — Developer',
    description: 'Minimal developer portfolio with project showcase and contact form',
    tags: ['portfolio', 'personal', 'developer'],
    content: `Create a developer portfolio website:

- Navigation: sticky top bar with name/logo, section links, and a dark/light mode toggle
- Hero: large name, animated typing effect for roles ("Full-Stack Developer", "Open Source Contributor"), and social links (GitHub, LinkedIn, Twitter)
- About: short bio paragraph with a profile photo placeholder and a "Download Resume" button
- Skills: categorized skill chips (Languages, Frameworks, Tools, Cloud) with subtle hover animations
- Projects: 4-6 project cards in a grid. Each card has a screenshot area, title, description, tech stack tags, and "Live Demo" / "Source Code" buttons
- Experience: vertical timeline with company, role, dates, and bullet points
- Contact: simple form (name, email, message) with validation
- Footer: social links and copyright

Design: Dark theme default. Monospace accents for code-related text. Subtle gradient borders on cards.`,
  },
  {
    title: 'Restaurant Website',
    description: 'Elegant restaurant site with menu, reservations, and location',
    tags: ['landing-page', 'food', 'business'],
    content: `Build an elegant restaurant website:

- Hero: full-bleed food photography background (use a placeholder image), restaurant name in serif font, tagline, and "Reserve a Table" button
- About section: the restaurant story with side-by-side text and image layout
- Menu: tabbed categories (Starters, Mains, Desserts, Drinks). Each item shows name, description, dietary icons (V, VG, GF), and price. Right-aligned prices.
- Chef's specials: horizontal scroll carousel with large food cards
- Reservations: date picker, time selector, party size, name/phone fields
- Gallery: masonry grid of 8 placeholder food/interior photos with lightbox on click
- Location: embedded map placeholder, address, hours, and phone
- Footer: newsletter signup, social links, hours summary

Design: Warm color palette (cream, burgundy, gold). Serif headings, sans-serif body. Subtle parallax on hero. Mobile: collapsible menu sections.`,
  },

  // ── Dashboards ────────────────────────────────────────────────
  {
    title: 'Analytics Dashboard',
    description: 'Data-rich admin dashboard with charts, KPIs, and data tables',
    tags: ['dashboard', 'analytics', 'admin'],
    content: `Build a responsive analytics dashboard:

- Sidebar: collapsible nav with icons for Dashboard, Analytics, Users, Settings, and a user avatar at the bottom
- Top bar: page title, global search, notification bell with badge, and profile dropdown
- KPI row: 4 metric cards (Revenue, Users, Conversion Rate, Avg Session Duration) with sparkline charts and percentage change indicators (green up / red down)
- Main chart: large area chart showing "Revenue Over Time" with 7d/30d/90d toggle
- Secondary charts row: donut chart (Traffic Sources), bar chart (Top Pages), line chart (User Growth)
- Recent activity table: sortable columns (User, Action, Page, Time), pagination, and row hover highlight
- Quick filters: date range picker and segment dropdown

Design: Dark theme. Card-based layout with subtle borders. Use CSS custom properties for the color system. Charts can use placeholder SVGs or simple canvas-drawn shapes.`,
  },
  {
    title: 'Project Management Board',
    description: 'Kanban board with drag-and-drop columns, filters, and task modals',
    tags: ['dashboard', 'productivity', 'kanban'],
    content: `Build a Kanban-style project management board:

- Header: project name, member avatars, "Add Member" button, and view toggle (Board / List / Calendar)
- Filter bar: search, assignee filter, priority filter, label filter
- Board: 4 draggable columns (Backlog, In Progress, Review, Done) with task count badges
- Task cards: title, colored priority dot (red/yellow/green), assignee avatar, due date, label chips, and a comment count icon
- Add task: "+" button at the bottom of each column opens an inline form (title, description, assignee, priority)
- Task detail modal: full task view with title, description (editable), subtask checklist with progress bar, activity log, and comment thread
- Sidebar (collapsible): project list with active indicator

Design: Light theme with soft shadows. Smooth drag animations. Color-coded priority and labels. Mobile: columns stack vertically as swipeable sections.`,
  },

  // ── E-Commerce ────────────────────────────────────────────────
  {
    title: 'E-Commerce Product Page',
    description: 'Product detail page with gallery, reviews, and add-to-cart',
    tags: ['e-commerce', 'product', 'shopping'],
    content: `Build a product detail page for an e-commerce store:

- Breadcrumb: Home > Category > Product Name
- Image gallery: large main image with 4 thumbnail selectors below. Click thumbnail to swap main image.
- Product info: title, star rating (4.5/5 with review count), price with strikethrough original price and discount badge
- Variant selectors: color swatches (circle buttons), size dropdown
- Quantity: increment/decrement stepper
- Add to Cart button (primary), Buy Now button (secondary), wishlist heart icon
- Shipping info: estimated delivery, free shipping threshold bar
- Tabs: Description, Specifications (table), Reviews (list with star filter)
- Reviews: individual review cards with avatar, name, date, star rating, review text, and helpful/not helpful buttons
- Related products: horizontal scroll of 4-6 product cards
- Sticky mobile footer: price + Add to Cart button

Design: Clean white background. Product image takes 50% width on desktop. Trust badges below the CTA.`,
  },

  // ── Tools & Utilities ─────────────────────────────────────────
  {
    title: 'Markdown Editor',
    description: 'Split-pane Markdown editor with live preview and toolbar',
    tags: ['tool', 'editor', 'productivity'],
    content: `Build a Markdown editor with live preview:

- Toolbar: bold, italic, heading (H1-H3), link, image, code block, unordered list, ordered list, quote, horizontal rule, undo/redo buttons
- Split pane: left = editable textarea with monospace font, right = rendered HTML preview
- The preview should update in real-time as the user types
- Sync scroll: scrolling one pane scrolls the other proportionally
- Word/character count in the status bar
- Export options: "Copy HTML", "Copy Markdown", "Download .md" buttons
- Keyboard shortcuts: Ctrl+B bold, Ctrl+I italic, Ctrl+K link
- Dark/light mode toggle
- Local storage: auto-save content so it persists across page reloads

Design: VS Code-inspired dark theme by default. Monospace font for editor, proportional for preview. Subtle syntax highlighting in the editor pane using colored text.`,
  },
  {
    title: 'Color Palette Generator',
    description: 'Generate, explore, and export harmonious color palettes',
    tags: ['tool', 'design', 'creative'],
    content: `Build a color palette generator tool:

- Main display: 5 color columns filling the viewport width. Each column shows the color, its hex code, RGB values, and HSL values
- Generate: spacebar or "Generate" button creates a random harmonious palette
- Lock: click the lock icon on any color to freeze it during regeneration
- Adjust: click a color to open a popover with hue/saturation/lightness sliders
- Harmony modes: dropdown to select Analogous, Complementary, Triadic, Split-complementary, Monochromatic
- Contrast checker: click two colors to see their WCAG contrast ratio (AA/AAA pass/fail)
- Export: "Copy CSS Variables", "Copy Tailwind Config", "Export as PNG" buttons
- Saved palettes: save palettes to localStorage, display them in a grid below
- Accessibility: each column shows black and white text previews so users can judge readability

Design: Minimal chrome — let the colors dominate. Fixed bottom toolbar. Keyboard-friendly (spacebar to generate, arrow keys to shift hue). Responsive: stack columns vertically on mobile.`,
  },

  // ── Social / Community ────────────────────────────────────────
  {
    title: 'Social Media Feed',
    description: 'Twitter/X-style feed with posts, likes, comments, and profile cards',
    tags: ['social', 'feed', 'community'],
    content: `Build a social media feed interface:

- Left sidebar: navigation (Home, Explore, Notifications, Messages, Profile), trending topics, and "Post" button
- Main feed: infinite-scroll list of posts. Each post has: avatar, display name, username, timestamp, text content (with hashtag and mention highlighting), optional image attachment, and action bar (comment count, repost count, like count with heart animation, share/bookmark)
- Compose box: at the top of the feed with avatar, textarea, character counter (280 max), and image upload button
- Right sidebar: "Who to follow" suggestions (3 user cards with Follow button), trending topics list
- Post detail view: clicking a post shows it with its reply thread below
- User profile card: hover over any avatar to see a popover with name, bio, follower/following counts, and Follow button

Design: Twitter-like layout with a max-width content column. Light theme with blue accent. Smooth heart animation on like. Show relative timestamps ("2h ago"). Mobile: hide sidebars, bottom tab nav.`,
  },

  // ── Finance ───────────────────────────────────────────────────
  {
    title: 'Personal Finance Tracker',
    description: 'Budget tracker with expense categories, charts, and transaction history',
    tags: ['finance', 'tracker', 'productivity'],
    content: `Build a personal finance tracking dashboard:

- Summary cards: Total Balance, Income this month, Expenses this month, Savings rate (percentage with progress ring)
- Add transaction: floating action button opens a modal with type (income/expense), amount, category dropdown, date, and note
- Category breakdown: donut chart showing expense distribution (Food, Transport, Housing, Entertainment, etc.) with color-coded legend
- Monthly trend: line chart comparing income vs expenses over the last 6 months
- Transaction list: filterable by date range, category, and type. Columns: date, description, category with colored tag, amount (green for income, red for expense), running balance
- Budget targets: set monthly limits per category with progress bars (green < 80%, yellow 80-100%, red > 100%)
- Recurring transactions: separate section for subscriptions and regular bills

Design: Clean dashboard style. Green for income, red for expenses, blue for neutral. Card-based layout. Mobile-first with bottom navigation.`,
  },

  // ── Education ─────────────────────────────────────────────────
  {
    title: 'Online Course Platform',
    description: 'Course catalog with video player, progress tracking, and quizzes',
    tags: ['education', 'learning', 'course'],
    content: `Build an online course platform landing and course view:

- Course catalog page: grid of course cards with thumbnail, title, instructor, rating, duration, price badge, and "Enroll" button. Filter by category and difficulty level.
- Course detail page: hero with course title, description, instructor bio card, "What you'll learn" checklist, curriculum accordion (modules > lessons), student reviews
- Lesson view: video player area (placeholder), lesson title, lesson description, and navigation (Previous / Next Lesson buttons)
- Progress sidebar: course outline with checkmarks for completed lessons, current lesson highlighted, overall progress bar at the top
- Quiz component: multiple-choice questions with instant feedback (green correct, red incorrect with explanation), score summary at the end
- Notes panel: collapsible side panel where students can take timestamped notes per lesson

Design: Education-focused with warm, approachable colors. Large readable text. Clear visual hierarchy between modules and lessons. Accessible color contrast.`,
  },

  // ── Health & Fitness ──────────────────────────────────────────
  {
    title: 'Workout Tracker App',
    description: 'Log workouts, track progress with charts, and browse exercise library',
    tags: ['health', 'fitness', 'tracker'],
    content: `Build a workout tracking web app:

- Dashboard: today's workout summary, weekly activity heatmap (like GitHub contributions), streak counter
- Log workout: select exercise from searchable list, enter sets/reps/weight, rest timer with audio alert
- Exercise library: categorized grid (Chest, Back, Legs, Shoulders, Arms, Core) with exercise name, target muscles, and a GIF/image placeholder showing form
- Progress charts: per-exercise line chart showing weight progression over time, volume chart (total weight x reps per session)
- Workout templates: save and reuse workout routines. "Start Workout" button starts a guided session
- Personal records: table showing PRs per exercise with date achieved and improvement delta
- Calendar view: month view with workout indicators, click a day to see that day's log

Design: Energetic color scheme (electric blue, neon green accents on dark). Large touch targets for mobile use during workouts. Timer UI should be prominent and easy to read at arm's length.`,
  },

  // ── Creative ──────────────────────────────────────────────────
  {
    title: 'Music Player Interface',
    description: 'Spotify-inspired music player with playlists, visualizer, and queue',
    tags: ['creative', 'music', 'media'],
    content: `Build a music player web interface:

- Left sidebar: library navigation (Home, Search, Your Library), followed by playlist list with album art thumbnails
- Main view: currently viewing playlist/album with header (large album art, title, artist, track count, duration), and track list table (number, title, artist, album, duration, explicit badge)
- Now Playing bar (fixed bottom): album art thumbnail, song title + artist, play/pause/skip controls, progress bar with elapsed/remaining time, volume slider, queue button, repeat/shuffle toggles
- Search page: search bar with category pills (Songs, Artists, Albums, Playlists), results grid
- Audio visualizer: animated bars or waveform that responds to a simulated audio signal in the Now Playing bar
- Queue panel: slide-in panel showing upcoming tracks with drag-to-reorder
- Artist page: header image, artist name, monthly listeners, top tracks, albums grid, related artists

Design: Spotify-dark aesthetic (near-black background, green accent for active states). Smooth transitions between views. Album art colors could tint the page header.`,
  },
  {
    title: 'Recipe Collection App',
    description: 'Browse, save, and organize recipes with cooking mode and shopping list',
    tags: ['food', 'creative', 'lifestyle'],
    content: `Build a recipe collection web app:

- Browse: masonry grid of recipe cards with food photo placeholder, title, prep time, difficulty badge, dietary tags (Vegan, Gluten-Free, etc.), and save/heart button
- Recipe detail: hero image, title, servings adjuster (increase/decrease updates ingredient quantities), prep time, cook time, total time, difficulty
- Ingredients list: checkable items with quantities that adjust to serving size
- Instructions: numbered steps with optional step images. "Cooking Mode" button enters a distraction-free view with large text and step-by-step navigation
- Shopping list: aggregated from selected recipes, grouped by aisle/category, with checkboxes
- Categories: filter by meal type (Breakfast, Lunch, Dinner, Snack, Dessert), cuisine (Italian, Asian, Mexican, etc.), and dietary restrictions
- Saved recipes: personal collection page with custom folder/tags organization

Design: Warm, appetizing palette (warm white, terracotta, sage green). Large food photos. Clean typography. Mobile-first — cooking mode should work great on a phone propped on a counter.`,
  },

  // ── Real Estate ───────────────────────────────────────────────
  {
    title: 'Real Estate Listings',
    description: 'Property listing page with map view, filters, and virtual tour',
    tags: ['real-estate', 'listings', 'business'],
    content: `Build a real estate property listing site:

- Search bar: location autocomplete, property type dropdown (House, Apartment, Condo, Land), price range slider, bedrooms/bathrooms selectors
- Split view: left = scrollable property cards, right = map with property pins (clicking a pin highlights the card and vice versa)
- Property card: main photo, price, address, bed/bath/sqft icons, days on market badge, "Saved" heart toggle
- Map: placeholder map area with numbered pins corresponding to listings. Clicking a pin shows a tooltip with photo, price, and address.
- Property detail page: photo gallery (click to expand), key facts grid, description, features checklist, estimated mortgage calculator (loan amount, interest rate, term → monthly payment), neighborhood stats
- Contact agent: form with name, email, phone, message, and preferred tour time
- Similar properties: carousel at bottom

Design: Professional and trustworthy. Blue and white primary. Property photos prominent. Clean data presentation for specs. Map should feel integrated, not bolted on. Mobile: map toggles to full-screen overlay.`,
  },

  // ── Developer Tools ───────────────────────────────────────────
  {
    title: 'API Documentation Site',
    description: 'Clean API docs with endpoint explorer, code samples, and try-it-live',
    tags: ['developer', 'api', 'documentation'],
    content: `Build an API documentation website:

- Sidebar: hierarchical navigation with collapsible sections (Authentication, Users, Projects, Billing), search, and version selector dropdown
- Endpoint page: HTTP method badge (GET green, POST blue, PUT orange, DELETE red), endpoint path with parameters highlighted, description
- Parameters table: name, type, required/optional, description, default value
- Code samples: tabbed examples in cURL, JavaScript, Python, Go with syntax highlighting and "Copy" button
- Response section: example response JSON with syntax highlighting, status code badge, and response schema table
- Try it live: collapsible panel with input fields for each parameter, "Send Request" button, and response viewer showing status, headers, and body
- Authentication section: explanation of API key auth with a code example for setting the header
- Rate limits: table showing per-endpoint rate limits
- Changelog: reverse-chronological list of API changes

Design: Clean documentation style (like Stripe docs). Light theme with high readability. Fixed sidebar, scrollable content. Code blocks with dark background. Mobile: sidebar collapses to hamburger.`,
  },

  // ── Events ────────────────────────────────────────────────────
  {
    title: 'Event Countdown & RSVP Page',
    description: 'Event page with countdown timer, schedule, speakers, and RSVP form',
    tags: ['events', 'marketing', 'landing-page'],
    content: `Build an event landing page:

- Hero: event name, date, and venue with a live countdown timer (days, hours, minutes, seconds) displayed in large flip-clock style digits
- About: event description, key highlights in an icon grid (Speakers, Workshops, Networking, After-party)
- Schedule: day-by-day timeline with time, talk title, speaker name, and room/track label. Tabbed if multi-day event.
- Speakers: grid of speaker cards with photo, name, title, company, and short bio. Click to expand full bio.
- Venue: location info with embedded map placeholder, directions, parking, and nearby hotels
- Sponsors: logo grid organized by tier (Platinum, Gold, Silver)
- RSVP/Tickets: form with name, email, ticket type dropdown (General, VIP, Student), quantity, and total price display. "Get Tickets" CTA.
- FAQ: accordion

Design: Bold and energetic. Dark background with vibrant accent color (electric purple or orange). Large typography for the countdown. Animated entrance for sections on scroll.`,
  },

  // ── Weather ───────────────────────────────────────────────────
  {
    title: 'Weather Dashboard',
    description: 'Beautiful weather app with forecasts, radar, and location search',
    tags: ['weather', 'dashboard', 'utility'],
    content: `Build a weather dashboard:

- Location search: autocomplete city search with recent locations
- Current conditions: large temperature display, weather icon (sun, clouds, rain, snow — use emoji or simple SVG), "feels like" temp, condition text, wind speed/direction, humidity, UV index, visibility
- Hourly forecast: horizontal scroll of next 24 hours with time, icon, and temperature
- 7-day forecast: daily rows with day name, weather icon, high/low temps, precipitation chance bar, and wind speed
- Weather details cards: sunrise/sunset times with arc visualization, pressure, dew point, air quality index with color-coded scale
- Radar/map: placeholder area for weather radar imagery
- Background: dynamic gradient that changes based on current conditions and time of day (warm orange for sunny, blue-gray for cloudy, dark for night)

Design: Glassmorphism cards on a dynamic gradient background. Large, readable temperature numbers. Subtle animations (clouds drifting, rain drops). Mobile-optimized single column layout.`,
  },

  // ── Web3 ──────────────────────────────────────────────────────
  {
    title: 'NFT Marketplace',
    description: 'Browse, bid, and showcase NFT collections with wallet connect',
    tags: ['web3', 'nft', 'marketplace'],
    content: `Build an NFT marketplace interface:

- Hero: featured collection banner with collection name, floor price, volume, and "Explore" button
- Trending: horizontal scroll of top collections with rank, collection image, name, floor price, and 24h volume change (green/red)
- Browse: grid of NFT cards with image, collection name, NFT name, current price (in ETH with USD equivalent), "Buy Now" button, and time left if auction
- Filters sidebar: collection, price range, status (Buy Now, Auction, Has Offers), traits/properties
- NFT detail: large image, name, owner, collection link, price, "Buy Now" / "Place Bid" buttons, price history chart, traits grid with rarity percentages, activity table (Listing, Sale, Transfer events)
- Profile page: user's avatar, wallet address (truncated with copy button), owned NFTs grid, created NFTs, favorites, activity
- Connect Wallet: modal with wallet options (MetaMask, WalletConnect, Coinbase Wallet) — show connected state with address and ETH balance

Design: Dark theme with subtle gradients. NFT images front and center. Rounded cards with hover scale effect. Web3-native feel with gradient borders and glow effects.`,
  },

  // ── Blog ──────────────────────────────────────────────────────
  {
    title: 'Technical Blog',
    description: 'Developer blog with code snippets, table of contents, and reading time',
    tags: ['blog', 'developer', 'content'],
    content: `Build a technical blog:

- Home: list of blog posts sorted by date. Each post card shows: title, excerpt (2 lines), author avatar + name, publish date, reading time estimate, category tag
- Post page: full article with table of contents sidebar (auto-generated from headings, highlights current section on scroll), estimated reading time, author card at top, share buttons (Twitter, LinkedIn, Copy Link)
- Code blocks: syntax-highlighted with language label, line numbers, and "Copy" button. Support for multiple languages.
- Article elements: headings, paragraphs, inline code, blockquotes, images with captions, ordered/unordered lists, tables, callout boxes (info, warning, tip)
- Author page: bio, social links, and list of their articles
- Category pages: filtered post list
- Newsletter: email signup form in the sidebar and at the end of each post
- Dark/light mode: reader preference toggle that persists

Design: Reading-optimized typography (large body text, generous line height). Max-width content column (~720px). Clean code blocks with dark background regardless of theme. Serif font option for body text.`,
  },

  // ── Travel ────────────────────────────────────────────────────
  {
    title: 'Travel Destination Guide',
    description: 'Explore destinations with photo galleries, itineraries, and travel tips',
    tags: ['travel', 'lifestyle', 'creative'],
    content: `Build a travel destination guide website:

- Hero: full-bleed destination photo with destination name overlay, tagline ("Discover the magic of Kyoto"), and "Plan Your Trip" CTA
- Quick facts: icon grid showing best time to visit, average cost per day, language, currency, time zone, and visa requirements
- Top attractions: grid of attraction cards with photo, name, category (Temple, Market, Park), rating, and estimated visit duration
- Itineraries: tabbed suggested itineraries (3 days, 5 days, 7 days). Each day shows a timeline of activities with times, locations, descriptions, and tips
- Photo gallery: masonry grid with category filter (Architecture, Food, Nature, Culture). Lightbox on click with swipe navigation.
- Practical tips: accordion sections for Getting Around, Where to Stay (budget tiers), Local Cuisine, Cultural Etiquette, Safety Tips, Packing List
- Map: interactive area showing attractions as pins with category colors
- Related destinations: "You might also like" carousel

Design: Editorial magazine style. Large, immersive photography. Warm, inviting palette. Serif headings for editorial feel. Generous whitespace. Mobile: single-column scrolling experience.`,
  },
];

async function main() {
  console.log(`Seeding ${PROMPTS.length} community prompts to ${CONVEX_URL}...`);

  // Batch in groups of 10 to avoid hitting mutation size limits
  const BATCH = 10;
  for (let i = 0; i < PROMPTS.length; i += BATCH) {
    const batch = PROMPTS.slice(i, i + BATCH);
    await client.mutation(internal.prompts.seed, { prompts: batch });
    console.log(`  seeded ${Math.min(i + BATCH, PROMPTS.length)}/${PROMPTS.length}`);
  }

  console.log('Done. Community library now has diverse prompts across categories.');
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
