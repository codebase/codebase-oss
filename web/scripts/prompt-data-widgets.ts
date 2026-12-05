/**
 * Svelte single-page reactive widget templates (scaffold rebalance).
 *
 * The library was Next.js-heavy after Groups 1–6 landed (~68% next,
 * ~0.2% svelte). The plan calls for ~20% svelte. This data file feeds
 * `widgetPrompts` in `generate-prompts.ts`, producing single-page
 * reactive widgets that fit the svelte scaffold's strengths: small
 * bundle, fast preview, no router or SSR.
 *
 * Cross-product of WIDGET_ARCHETYPES × WIDGET_SUBJECTS × WIDGET_THEMES
 * yields ≥ 20,000 entries before dedupe. Source kept compact via
 * flatMap; entries can be added by extending the three subject lists
 * without touching the generator.
 */

import type { ScaffoldId } from "../lib/promptTagCatalog";

export interface WidgetEntry {
  /** Title — combinatorial: "${subject} ${archetype} (${theme})". */
  name: string;
  /** Steers prose shape inside `widgetPrompts`. */
  archetype: string;
  /** Visual treatment cue, picked into the prompt's design line. */
  theme: string;
  /** Topical scope used for description and tag inheritance. */
  subject: string;
  /** Extra leaf tags beyond `widget` and `scaffold-svelte`. */
  tags: string[];
  scaffold: ScaffoldId;
}

// ─── Archetypes (50) — single-page reactive widget shapes ────────

const WIDGET_ARCHETYPES: { name: string; tag: string }[] = [
  { name: "Timer", tag: "timer" },
  { name: "Stopwatch", tag: "timer" },
  { name: "Countdown", tag: "timer" },
  { name: "Pomodoro Timer", tag: "timer" },
  { name: "Interval Timer", tag: "timer" },
  { name: "Counter", tag: "counter" },
  { name: "Tally", tag: "counter" },
  { name: "Tracker", tag: "tracker" },
  { name: "Streak Tracker", tag: "tracker" },
  { name: "Habit Checkmark", tag: "tracker" },
  { name: "Progress Bar", tag: "progress" },
  { name: "Goal Meter", tag: "progress" },
  { name: "Gauge", tag: "gauge" },
  { name: "Live Ticker", tag: "ticker" },
  { name: "Sparkline", tag: "sparkline" },
  { name: "Heatmap", tag: "heatmap" },
  { name: "Calendar Heatmap", tag: "heatmap" },
  { name: "Leaderboard", tag: "leaderboard" },
  { name: "Vote Card", tag: "poll" },
  { name: "Poll", tag: "poll" },
  { name: "Quick Survey", tag: "poll" },
  { name: "Reaction Bar", tag: "social" },
  { name: "Mood Picker", tag: "tracker" },
  { name: "Calculator", tag: "calculator" },
  { name: "Converter", tag: "converter" },
  { name: "Unit Converter", tag: "converter" },
  { name: "Rate Calculator", tag: "calculator" },
  { name: "Tip Splitter", tag: "calculator" },
  { name: "Split Bill", tag: "calculator" },
  { name: "Date Picker", tag: "input" },
  { name: "Range Slider", tag: "input" },
  { name: "Color Picker", tag: "input" },
  { name: "Dice Roller", tag: "random" },
  { name: "Random Picker", tag: "random" },
  { name: "Wheel Spinner", tag: "random" },
  { name: "Coin Flip", tag: "random" },
  { name: "Breathing Exercise", tag: "wellness" },
  { name: "Focus Session", tag: "wellness" },
  { name: "Meditation Bell", tag: "wellness" },
  { name: "Guided Stretch", tag: "wellness" },
  { name: "Pose Reminder", tag: "wellness" },
  { name: "Word Counter", tag: "writing" },
  { name: "Reading Time Estimator", tag: "writing" },
  { name: "Typing Test", tag: "writing" },
  { name: "Reaction Test", tag: "game" },
  { name: "Aim Trainer", tag: "game" },
  { name: "Memory Match", tag: "game" },
  { name: "Snake Demo", tag: "game" },
  { name: "Particle Playground", tag: "creative" },
  { name: "Drawing Pad", tag: "creative" },
];

// ─── Subjects (60) — what the widget tracks / counts / converts ──

const WIDGET_SUBJECTS: { name: string; tags: string[] }[] = [
  { name: "Workout", tags: ["fitness"] },
  { name: "Run", tags: ["fitness"] },
  { name: "Cycling", tags: ["fitness"] },
  { name: "Swim", tags: ["fitness"] },
  { name: "Yoga", tags: ["fitness", "wellness"] },
  { name: "Pilates", tags: ["fitness"] },
  { name: "HIIT", tags: ["fitness"] },
  { name: "Stretch", tags: ["fitness", "wellness"] },
  { name: "Walk", tags: ["fitness"] },
  { name: "Climbing", tags: ["fitness"] },
  { name: "Study", tags: ["education"] },
  { name: "Reading", tags: ["education"] },
  { name: "Coding", tags: ["developer"] },
  { name: "Writing", tags: ["writing"] },
  { name: "Drawing", tags: ["creative"] },
  { name: "Painting", tags: ["creative"] },
  { name: "Practice", tags: ["education"] },
  { name: "Lesson", tags: ["education"] },
  { name: "Lecture", tags: ["education"] },
  { name: "Exam Prep", tags: ["education"] },
  { name: "Sleep", tags: ["wellness"] },
  { name: "Hydration", tags: ["wellness"] },
  { name: "Meditation", tags: ["wellness"] },
  { name: "Mood", tags: ["wellness"] },
  { name: "Mindfulness", tags: ["wellness"] },
  { name: "Gratitude", tags: ["wellness"] },
  { name: "Journaling", tags: ["wellness", "writing"] },
  { name: "Affirmation", tags: ["wellness"] },
  { name: "Breath", tags: ["wellness"] },
  { name: "Calm", tags: ["wellness"] },
  { name: "Recipe", tags: ["food"] },
  { name: "Cooking", tags: ["food"] },
  { name: "Baking", tags: ["food"] },
  { name: "Brewing", tags: ["food"] },
  { name: "Coffee", tags: ["food"] },
  { name: "Tea", tags: ["food"] },
  { name: "Wine", tags: ["food"] },
  { name: "Cocktail", tags: ["food"] },
  { name: "Tasting", tags: ["food"] },
  { name: "Plate", tags: ["food"] },
  { name: "Travel", tags: ["travel"] },
  { name: "Trip", tags: ["travel"] },
  { name: "Itinerary", tags: ["travel"] },
  { name: "Currency", tags: ["finance", "travel"] },
  { name: "Budget", tags: ["finance"] },
  { name: "Savings", tags: ["finance"] },
  { name: "Tip", tags: ["finance", "food"] },
  { name: "Mortgage", tags: ["finance"] },
  { name: "Loan", tags: ["finance"] },
  { name: "Investment", tags: ["finance"] },
  { name: "Crypto", tags: ["crypto"] },
  { name: "Stock", tags: ["finance"] },
  { name: "Sales", tags: ["sales"] },
  { name: "Lead", tags: ["sales"] },
  { name: "Pipeline", tags: ["sales"] },
  { name: "Project", tags: ["productivity"] },
  { name: "Sprint", tags: ["productivity"] },
  { name: "Stand-up", tags: ["productivity"] },
  { name: "Retro", tags: ["productivity"] },
  { name: "Standalone", tags: ["productivity"] },
];

// ─── Themes (10) — visual treatment cue per prompt ───────────────

const WIDGET_THEMES: string[] = [
  "Minimal",
  "Brutalist",
  "Glassmorphism",
  "Neumorphism",
  "Retro",
  "Cyberpunk",
  "Kawaii",
  "Editorial",
  "Pastel",
  "Monochrome",
];

// ─── Cross-product (50 × 60 × 10 = 30,000 raw entries) ───────────
// Title pattern keeps each combination uniquely identifiable.

export const SVELTE_WIDGETS: WidgetEntry[] = WIDGET_ARCHETYPES.flatMap((a) =>
  WIDGET_SUBJECTS.flatMap((s) =>
    WIDGET_THEMES.map((t) => ({
      name: `${s.name} ${a.name} (${t})`,
      archetype: a.tag,
      theme: t,
      subject: s.name,
      tags: ["widget", a.tag, ...s.tags],
      scaffold: "svelte" as const,
    })),
  ),
);
