import type { Attachment } from '@/lib/fileAttachment';
import { BASE_SCAFFOLD, type BaseRecipeId } from '@/lib/baseApps';

export type CreateLookId = 'auto' | 'crisp' | 'loud' | 'editorial' | 'playful';
export type CreateStartingPointId =
  | 'blank'
  | 'web-app'
  | 'base-app'
  | 'game'
  | 'dashboard'
  | 'store';

/** Icon key resolved to a component in the UI layer, so this module stays
 *  framework-free and importable from non-React code. */
export type CreateStartingPointIcon =
  | 'spark'
  | 'app'
  | 'wallet'
  | 'game'
  | 'dashboard'
  | 'store';

export interface CreateLook {
  id: CreateLookId;
  label: string;
  description: string;
  instruction: string;
  swatches: readonly string[];
}

export interface CreateStartingPoint {
  id: CreateStartingPointId;
  label: string;
  description: string;
  example: string;
  /** `null` means "do not pin" — the backend resolves a scaffold from the brief. */
  scaffoldId: string | null;
  /** Base recipe pinned with `scaffold-base`; only the Base starting point sets one. */
  recipe?: BaseRecipeId | null;
  icon: CreateStartingPointIcon;
  accent: string;
}

export interface CreateHandoff {
  version: 1;
  brief: string;
  agentPrompt: string;
  lookId: CreateLookId;
  startingPointId: CreateStartingPointId;
  /** `null` when the starting point is Blank — see {@link CreateStartingPoint}. */
  scaffoldId: string | null;
  /** Base recipe travelling with a `scaffold-base` pin; `null` otherwise. */
  recipe: BaseRecipeId | null;
  /**
   * Model chosen on /create, applied before the build auto-starts. `null` falls
   * back to the workspace default — which is why the choice has to travel with
   * the handoff: the workspace's own picker only mounts after the build began.
   */
  modelId: string | null;
  attachments: Attachment[];
  createdAt: number;
}

export const CREATE_HANDOFF_STORAGE_PREFIX = 'codebase-create-handoff:';

export const CREATE_LOOKS: readonly CreateLook[] = [
  {
    id: 'auto',
    label: 'Auto',
    description: 'Choose a fitting visual direction from the brief.',
    instruction: 'Choose a distinctive visual direction that fits the subject and audience.',
    swatches: ['#e5e7eb', '#3b82f6', '#22c55e'],
  },
  {
    id: 'crisp',
    label: 'Crisp',
    description: 'Quiet, precise, and product-focused.',
    instruction: 'Use a crisp product aesthetic with disciplined spacing, restrained color, and highly legible UI.',
    swatches: ['#f8fafc', '#171717', '#38bdf8'],
  },
  {
    id: 'loud',
    label: 'Loud',
    description: 'High contrast with a confident personality.',
    instruction: 'Use bold contrast, expressive type, and a confident composition without sacrificing usability.',
    swatches: ['#facc15', '#ef4444', '#111827'],
  },
  {
    id: 'editorial',
    label: 'Editorial',
    description: 'Typography-led and content-rich.',
    instruction: 'Use an editorial visual direction with strong typography, clear hierarchy, and deliberate image placement.',
    swatches: ['#f5f5f4', '#1c1917', '#dc2626'],
  },
  {
    id: 'playful',
    label: 'Playful',
    description: 'Friendly, colorful, and energetic.',
    instruction: 'Use a playful but polished direction with lively color, friendly shapes, and purposeful motion.',
    swatches: ['#22c55e', '#ec4899', '#60a5fa'],
  },
] as const;

export const CREATE_STARTING_POINTS: readonly CreateStartingPoint[] = [
  {
    id: 'web-app',
    label: 'Web app',
    description: 'A polished multi-screen product.',
    example: 'A habit coach that turns weekly goals into a calm daily plan',
    scaffoldId: 'scaffold-next',
    icon: 'app',
    accent: '#38bdf8',
  },
  {
    id: 'base-app',
    label: 'Base app',
    description: 'Wallet-ready and built for Base.',
    example: 'A community prediction game with small USDC prizes on Base',
    scaffoldId: BASE_SCAFFOLD,
    recipe: 'social',
    icon: 'wallet',
    accent: '#2563eb',
  },
  {
    id: 'game',
    label: 'Game',
    description: 'A visual, playable browser experience.',
    example: 'A neon arcade survival game with upgrades and a local leaderboard',
    scaffoldId: 'scaffold-game',
    icon: 'game',
    accent: '#ec4899',
  },
  {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'Dense information made easy to scan.',
    example: 'An operations dashboard for monitoring jobs, incidents, and costs',
    scaffoldId: 'scaffold-react',
    icon: 'dashboard',
    accent: '#22c55e',
  },
  {
    id: 'store',
    label: 'Store',
    description: 'Products, discovery, and checkout flows.',
    example: 'A small streetwear shop with editorial product stories and a quick cart',
    scaffoldId: 'scaffold-next',
    icon: 'store',
    accent: '#f59e0b',
  },
] as const;

// Blank pins nothing. Naming a scaffold here would contradict the description:
// any non-null scaffoldId is pinned via `set-scaffold` before the build starts,
// which stops the backend from resolving one from the brief.
export const CREATE_BLANK_STARTING_POINT: CreateStartingPoint = {
  id: 'blank',
  label: 'Blank',
  description: 'Let the brief determine the structure.',
  example: '',
  scaffoldId: null,
  icon: 'spark',
  accent: '#94a3b8',
};

export function createHandoffStorageKey(id: string): string {
  return `${CREATE_HANDOFF_STORAGE_PREFIX}${id}`;
}

export function createLookById(id: CreateLookId): CreateLook {
  return CREATE_LOOKS.find((look) => look.id === id) ?? CREATE_LOOKS[0]!;
}

export function createStartingPointById(id: CreateStartingPointId): CreateStartingPoint {
  if (id === 'blank') return CREATE_BLANK_STARTING_POINT;
  return CREATE_STARTING_POINTS.find((point) => point.id === id) ?? CREATE_BLANK_STARTING_POINT;
}

const GENERIC_PRODUCT_STARTING_POINTS = new Set<CreateStartingPointId>([
  'web-app',
  'dashboard',
  'store',
]);

// Product types are useful creative hints, but Web app/Dashboard/Store must not
// silently override a technology the user named in the brief. Returning null
// lets the backend's authoritative scaffold resolver honor that request before
// planning. Specialized Base and Game starters remain hard pins because their
// scaffold capabilities are the reason the user selected them.
const EXPLICIT_FRONTEND_TECHNOLOGY_RE = /\b(?:next(?:\.js)?|react(?:\.js)?|svelte(?:kit)?|vue(?:\.js)?|angular|solid(?:js)?|astro|remix|vanilla(?:\s+(?:javascript|js))?|plain\s+(?:html|javascript|js)|no\s+(?:frontend\s+)?framework|without\s+(?:a\s+)?framework)\b/i;

export function resolveCreateStartingPointPin(
  brief: string,
  startingPointId: CreateStartingPointId,
): string | null {
  const startingPoint = createStartingPointById(startingPointId);
  if (
    GENERIC_PRODUCT_STARTING_POINTS.has(startingPointId)
    && EXPLICIT_FRONTEND_TECHNOLOGY_RE.test(brief)
  ) {
    return null;
  }
  return startingPoint.scaffoldId;
}

export function buildCreateAgentPrompt(
  brief: string,
  lookId: CreateLookId,
  startingPointId: CreateStartingPointId,
): string {
  const look = createLookById(lookId);
  const startingPoint = createStartingPointById(startingPointId);

  // Only the Type and Look choices are added to the brief. This deliberately
  // does NOT narrow the build: an earlier version appended "Create a polished
  // frontend draft", "Use realistic mocked local data" and "Do not add a
  // backend, authentication, payments, or external services", which talked the
  // agent out of the very thing the brief asked for and made the same prompt
  // behave differently here than in the workspace. Keep the contract identical
  // to the workspace's — the brief decides the scope.
  return [
    brief.trim(),
    '',
    'Build this as a working application, implementing whatever the brief requires.',
    `Starting point: ${startingPoint.label}.`,
    `Visual direction: ${look.instruction}`,
    '',
    'Make the result responsive on desktop and mobile. Avoid marketing copy that explains the interface instead of building it.',
  ].join('\n');
}

export function parseCreateHandoff(value: string | null): CreateHandoff | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<CreateHandoff>;
    // scaffoldId is nullable (Blank pins nothing). Requiring a string here
    // would reject every Blank draft and drop the whole handoff — brief and
    // attachments included — leaving the workspace on an empty prompt.
    if (
      parsed.version !== 1
      || typeof parsed.brief !== 'string'
      || typeof parsed.agentPrompt !== 'string'
      || !(typeof parsed.scaffoldId === 'string' || parsed.scaffoldId === null)
      || !Array.isArray(parsed.attachments)
    ) {
      return null;
    }
    // modelId is normalized rather than required, so a handoff written by an
    // older build still sitting in sessionStorage parses instead of being
    // discarded along with its brief.
    return {
      ...(parsed as CreateHandoff),
      modelId: typeof parsed.modelId === 'string' && parsed.modelId ? parsed.modelId : null,
      // Older handoffs predate recipes; the workspace treats null as "no recipe".
      recipe: typeof parsed.recipe === 'string' && parsed.recipe ? (parsed.recipe as BaseRecipeId) : null,
    };
  } catch {
    return null;
  }
}
