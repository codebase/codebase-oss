/**
 * Shared suggestion pool for workspace prompt chips.
 *
 * Each entry has a short, scannable `label` (shown on the chip) and the full
 * `prompt` (injected into the input on click, and surfaced as a hover tooltip).
 * Prompts are deliberately scoped to single-page, self-contained builds —
 * "frontend only", "local state", "mock data" — so they render in the preview
 * fast and rarely half-fail.  On each mount the components shuffle the pool and
 * pick a few at random, so returning users see fresh ideas.
 *
 * To add suggestions: append a `{ label, prompt }` entry.  Consumers read it
 * via {@link pickSuggestions}.
 */

export type Suggestion = {
  /** Short, scannable chip label (1-3 words). */
  label: string;
  /** Full prompt injected into the input on click; also the hover tooltip. */
  prompt: string;
};

const SUGGESTION_POOL: readonly Suggestion[] = [
  // ─── Static pages (fastest, near-zero failure) ──────────────────
  {
    label: "SaaS landing page",
    prompt:
      "Build a one-page SaaS landing page with a hero, three feature highlights, a simple pricing section, and a footer. Static and responsive, no backend.",
  },
  {
    label: "Portfolio site",
    prompt:
      "Build a personal portfolio page with an intro header, a grid of project cards, an about section, and contact links. Clean and responsive, no backend.",
  },
  {
    label: "Pricing page",
    prompt:
      "Build a pricing page with three tiers, a monthly/yearly toggle, and a feature list per plan. Static, no backend.",
  },
  {
    label: "Link-in-bio",
    prompt:
      "Build a mobile-first link-in-bio page with an avatar, a short bio, and a vertical stack of link buttons. Static, no backend.",
  },
  {
    label: "Resume / CV",
    prompt:
      "Build a single-page resume with a header, an experience timeline, a skills list, and education. Clean and print-friendly, no backend.",
  },
  {
    label: "Coming soon",
    prompt:
      "Build a coming-soon page with a headline, a short blurb, a countdown timer, and an email signup field. Frontend only, no backend.",
  },
  {
    label: "Restaurant site",
    prompt:
      "Build a one-page restaurant site with a hero, a menu grouped by section, opening hours, and a location block. Static, no backend.",
  },

  // ─── Self-contained interactive (local state only) ──────────────
  {
    label: "To-do app",
    prompt:
      "Build a to-do app where you can add, complete, and delete tasks. Keep everything in browser state, no backend.",
  },
  {
    label: "Tip calculator",
    prompt:
      "Build a tip calculator with bill amount, tip percentage, split between people, and a live total. Frontend only.",
  },
  {
    label: "Pomodoro timer",
    prompt:
      "Build a Pomodoro timer with start, pause, and reset controls and a 25-minute work / 5-minute break cycle. Frontend only.",
  },
  {
    label: "Markdown editor",
    prompt:
      "Build a markdown editor with a live side-by-side preview. All client-side, no backend.",
  },
  {
    label: "Color palette",
    prompt:
      "Build a color palette generator that shows swatches with copyable hex codes and a regenerate button. Frontend only.",
  },
  {
    label: "Quiz game",
    prompt:
      "Build a multiple-choice quiz game with a handful of questions, a running score, and a results screen. Frontend only.",
  },
  {
    label: "Memory game",
    prompt:
      "Build a memory match card game with flip animations, a move counter, and a win screen. Frontend only.",
  },
  {
    label: "Snake game",
    prompt:
      "Build a snake game: swipe or arrow keys to steer, food makes you grow, speed ramps up, score + best score, game over with instant retry.",
  },
  {
    label: "Breakout",
    prompt:
      "Build a breakout game: paddle follows mouse/touch, bricks take hits with particle bursts and sound, lives, score, and a win screen.",
  },
  {
    label: "Endless runner",
    prompt:
      "Build an endless runner: tap or space to jump over obstacles, speed ramps up over time, score by distance, screen shake on crash, instant retry.",
  },
  {
    label: "Unit converter",
    prompt:
      "Build a unit converter with tabs for length, weight, and temperature and live conversion as you type. Frontend only.",
  },
  {
    label: "Password generator",
    prompt:
      "Build a password generator with length and character-type options, a strength indicator, and a copy button. Frontend only.",
  },

  // ─── Looks impressive, still no backend (mock data) ─────────────
  {
    label: "Dashboard",
    prompt:
      "Build an analytics dashboard with a few stat cards and a simple chart using mock data. Frontend only, no backend.",
  },
  {
    label: "Weather app",
    prompt:
      "Build a weather app showing current conditions and a five-day forecast using placeholder data. Frontend only.",
  },
  {
    label: "Chat UI",
    prompt:
      "Build a chat interface with a message list and an input bar, prefilled with a few sample messages. Frontend only.",
  },
  {
    label: "Recipe page",
    prompt:
      "Build a recipe page with a photo, an ingredients checklist, numbered steps, and a serving-size scaler. Frontend only.",
  },
];

const SUGGESTION_POOL_FR: readonly Suggestion[] = [
  {
    label: "Page d’accueil SaaS",
    prompt:
      "Créez une page SaaS d’une seule page avec un hero, trois points forts, une section tarifs simple et un pied de page. Statique et responsive, sans backend.",
  },
  {
    label: "Portfolio",
    prompt:
      "Créez une page portfolio avec un en-tête d’intro, une grille de cartes de projets, une section à propos et des liens de contact. Responsive, sans backend.",
  },
  {
    label: "Page de tarifs",
    prompt:
      "Créez une page de tarifs avec trois offres, un sélecteur mensuel/annuel et une liste de fonctionnalités par offre. Statique, sans backend.",
  },
  {
    label: "Link-in-bio",
    prompt:
      "Créez une page link-in-bio mobile-first avec un avatar, une courte bio et une pile de boutons de liens. Statique, sans backend.",
  },
  {
    label: "CV",
    prompt:
      "Créez un CV d’une page avec en-tête, parcours professionnel, liste de compétences et formation. Soigné et imprimable, sans backend.",
  },
  {
    label: "Liste de tâches",
    prompt:
      "Créez une application de tâches où l’on peut ajouter, terminer et supprimer des tâches. Tout en mémoire du navigateur, sans backend.",
  },
  {
    label: "Calculateur de pourboire",
    prompt:
      "Créez un calculateur de pourboire avec montant, pourcentage, partage entre convives et total en direct. Frontend uniquement.",
  },
  {
    label: "Minuteur Pomodoro",
    prompt:
      "Créez un minuteur Pomodoro avec démarrage, pause et réinitialisation, et un cycle de 25 minutes de travail / 5 de pause. Frontend uniquement.",
  },
  {
    label: "Éditeur Markdown",
    prompt:
      "Créez un éditeur Markdown avec aperçu en direct côte à côte. Entièrement côté client, sans backend.",
  },
  {
    label: "Quiz",
    prompt:
      "Créez un jeu de quiz à choix multiples avec quelques questions, un score en cours et un écran de résultats. Frontend uniquement.",
  },
  {
    label: "Convertisseur d’unités",
    prompt:
      "Créez un convertisseur d’unités avec onglets longueur, poids et température et conversion en direct. Frontend uniquement.",
  },
  {
    label: "Tableau de bord",
    prompt:
      "Créez un tableau de bord analytique avec quelques cartes de statistiques et un graphique simple à partir de données fictives. Sans backend.",
  },
  {
    label: "Météo",
    prompt:
      "Créez une app météo affichant les conditions actuelles et des prévisions sur cinq jours à partir de données fictives. Frontend uniquement.",
  },
  {
    label: "Interface de chat",
    prompt:
      "Créez une interface de chat avec une liste de messages et une barre de saisie, préremplie de quelques messages d’exemple. Frontend uniquement.",
  },
];

/**
 * Chip labels have to keep four chips on ONE row. 28 characters overflowed the
 * 760px stage into a second row, so the budget is set by what fits, not by what
 * reads best — the full prompt stays available on hover via the chip's title.
 */
const LABEL_MAX_CHARS = 20;

/** Taken before the budget applies, so a label always names something. */
const MIN_LABEL_WORDS = 3;

/**
 * Derive a short chip label from a free-form prompt string.
 *
 * Used for prompts that arrive without a curated label — Convex-shared prompts
 * and API/skill-sourced starters.  Strips the common "Build a …" lead-in and
 * keeps a short noun phrase.
 */
export function labelFromPrompt(prompt: string): string {
  const stripped = prompt
    .trim()
    .replace(/^(build|create|make|design)\s+(a|an|the)\s+/i, "");
  // Drop any trailing sub-clause — it rarely helps a chip.
  const clause = stripped.replace(/[,.;:].*$/, "").trim();

  // Fill up to a character budget on word boundaries. A fixed four-word cut
  // produced sentence fragments for imperative prompts, so "Set up auth with
  // GitHub OAuth and magic link sign-in" rendered as the bare "Set up auth
  // with" — which reads as a complete phrase and tells the user nothing.
  const words = clause.split(/\s+/);
  let label = "";
  for (let i = 0; i < words.length; i++) {
    const next = label ? `${label} ${words[i]}` : words[i]!;
    // The first few words are taken regardless of the budget: one long token
    // ("passkey/WebAuthn") would otherwise exhaust it immediately and leave a
    // stub that names nothing — "Add a…".
    if (i >= MIN_LABEL_WORDS && next.length > LABEL_MAX_CHARS) break;
    label = next;
  }

  // Anything we clipped has to look clipped.
  if (label.length < clause.length) label = `${label}…`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Fisher–Yates shuffle (non-mutating).
 */
function shuffle<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/**
 * Return `count` suggestions.
 * Safe for SSR: returns the first `count` items deterministically
 * until the caller re-invokes post-mount (avoids hydration mismatch).
 */
export function pickSuggestions(count = 4, locale = "en"): Suggestion[] {
  return (locale === "fr" ? SUGGESTION_POOL_FR : SUGGESTION_POOL).slice(
    0,
    count,
  );
}

/**
 * Return `count` randomly-shuffled suggestions.
 * Call this inside a `useEffect` to avoid SSR/CSR hydration mismatch.
 */
export function shuffleSuggestions(count = 4, locale = "en"): Suggestion[] {
  return shuffle(locale === "fr" ? SUGGESTION_POOL_FR : SUGGESTION_POOL).slice(
    0,
    count,
  );
}

export { SUGGESTION_POOL, SUGGESTION_POOL_FR };

/**
 * Merge Convex-backed shared prompts into the suggestion pool.
 *
 * Called from the `useSuggestions` hook once the Convex query resolves.
 * Each shared prompt's `content` field becomes a suggestion's `prompt`, with a
 * short label derived from it.  The result is shuffled so users see a mix of
 * static and Convex-sourced prompts.
 */
export function mergeConvexSuggestions(
  convexPrompts: { content: string }[],
  count = 4,
  locale = "en",
): Suggestion[] {
  if (locale === "fr") return shuffleSuggestions(count, locale);

  const convexSuggestions: Suggestion[] = convexPrompts.map((p) => ({
    label: labelFromPrompt(p.content),
    prompt: p.content,
  }));
  const seen = new Set<string>();
  const merged = [...convexSuggestions, ...SUGGESTION_POOL].filter((s) => {
    if (seen.has(s.prompt)) return false;
    seen.add(s.prompt);
    return true;
  });
  return shuffle(merged).slice(0, count);
}
