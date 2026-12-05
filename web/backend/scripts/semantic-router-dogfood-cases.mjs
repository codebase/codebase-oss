export const SEMANTIC_ROUTER_DOGFOOD_CASES = Object.freeze([
  {
    id: 'landing-vanilla',
    category: 'visual-landing',
    scaffold: 'scaffold-vanilla',
    prompt: 'Build a polished responsive landing page for Relay, a developer deployment tool. Include a strong hero, workflow section, pricing, FAQ, and final CTA. Make every interaction work and use no external runtime assets or web fonts.',
  },
  {
    id: 'landing-react',
    category: 'visual-landing',
    scaffold: 'scaffold-react',
    prompt: 'Build a polished responsive landing page for LumaDesk, a focused support inbox. Include an interactive product preview, feature comparison, pricing, FAQ, and mobile navigation. Use local assets only.',
  },
  {
    id: 'landing-vanilla-minimal',
    category: 'visual-landing',
    scaffold: 'scaffold-vanilla-minimal',
    prompt: 'Build a visually distinctive single-page landing page for Signal Garden, a privacy-first analytics product. Include live-looking metrics, use cases, pricing, and an accessible CTA flow in one index.html. Use local assets only.',
  },
  {
    id: 'landing-next',
    category: 'visual-landing',
    scaffold: 'scaffold-next',
    prompt: 'Build a premium responsive landing site for Northline, a small product studio. Include home, work, services, and contact views with excellent typography and honest placeholder content. Use local assets only.',
  },
  {
    id: 'game-runner',
    category: 'game',
    scaffold: 'scaffold-game',
    prompt: 'Build Neon Relay, a polished side-scrolling arcade runner with original vector graphics, keyboard and touch controls, score, lives, escalating difficulty, pause, restart, and a clear game-over state.',
  },
  {
    id: 'game-puzzle',
    category: 'game',
    scaffold: 'scaffold-game',
    prompt: 'Build Circuit Bloom, a polished grid puzzle game with original graphics. Players rotate tiles to connect an energy source to every flower. Include four levels, move count, reset, win state, and touch controls.',
  },
  {
    id: 'game-defense',
    category: 'game',
    scaffold: 'scaffold-game',
    prompt: 'Build Signal Bastion, a polished compact tower-defense game with original graphics, placeable towers, visible enemy paths, waves, currency, health, upgrades, pause, and restart. Support mouse and touch.',
  },
  {
    id: 'game-rhythm',
    category: 'game',
    scaffold: 'scaffold-game',
    prompt: 'Build Pulse Grid, a polished rhythm-memory game with original animated graphics. Show a sequence of glowing pads for the player to repeat, with score, streak, difficulty progression, sound toggle, and restart.',
  },
  {
    id: 'dashboard-react',
    category: 'dashboard',
    scaffold: 'scaffold-react',
    breakPath: 'src/App.tsx',
    prompt: 'Build a responsive release operations dashboard with KPI cards, release status filters, searchable activity, an interactive detail panel, and a create-release modal with validation. Use realistic demo data.',
  },
  {
    id: 'dashboard-vanilla',
    category: 'dashboard',
    scaffold: 'scaffold-vanilla',
    breakPath: 'src/pages/home.js',
    prompt: 'Build a responsive incident operations dashboard with service health, incident severity filters, timeline details, owner assignment, and functional acknowledge and resolve actions using local persistence.',
  },
  {
    id: 'dashboard-vanilla-minimal',
    category: 'dashboard',
    scaffold: 'scaffold-vanilla-minimal',
    breakPath: 'index.html',
    prompt: 'Build a single-screen creator analytics dashboard with revenue and audience metrics, date filtering, content performance, searchable activity, and useful loading and empty states in one index.html.',
  },
  {
    id: 'dashboard-next',
    category: 'dashboard',
    scaffold: 'scaffold-next',
    breakPath: 'app/page.tsx',
    prompt: 'Build a responsive multi-page customer success dashboard with account health, risk filters, account details, tasks, and an accessible mobile navigation. Use honest demo data and local assets.',
  },
  {
    id: 'complex-rbac',
    category: 'complex-application',
    scaffold: 'scaffold-react',
    prompt: 'Build a multi-tenant admin application with authentication screens, role-based permissions, organization switching, audit logs, team invitations, a database-backed data model description, and complete responsive UI states.',
  },
  {
    id: 'complex-marketplace',
    category: 'complex-application',
    scaffold: 'scaffold-next',
    prompt: 'Build a full-stack marketplace interface with authentication, seller and buyer roles, product management, cart and checkout flow, order history, webhook status views, and an admin moderation area. Use safe demo adapters where backend credentials are unavailable.',
  },
  {
    id: 'complex-collaboration',
    category: 'complex-application',
    scaffold: 'scaffold-react',
    prompt: 'Build a real-time collaborative project workspace with authentication, role-based access, presence indicators, comments, activity history, notifications, and conflict-aware editing states. Provide a coherent demo implementation without external credentials.',
  },
  {
    id: 'complex-billing',
    category: 'complex-application',
    scaffold: 'scaffold-next',
    prompt: 'Build a subscription management portal with authentication, organization roles, plan changes, usage metering, invoices, payment-method states, webhook event history, and resilient loading, error, and dunning flows. Use safe demo adapters instead of live billing calls.',
  },
]);

export const ROUTINE_FOLLOW_UPS = Object.freeze([
  { sourceId: 'landing-vanilla', prompt: 'Change the primary CTA copy to "Ship your first release" and add a small keyboard-focus improvement. Preserve the existing design.' },
  { sourceId: 'landing-react', prompt: 'Add a dismissible announcement strip above the navigation. Preserve the existing design and all current behavior.' },
  { sourceId: 'landing-vanilla-minimal', prompt: 'Add a monthly versus annual pricing toggle that updates the displayed prices. Preserve the existing visual direction.' },
  { sourceId: 'landing-next', prompt: 'Add client-side validation and a clear success state to the contact form. Preserve the existing pages and design.' },
]);

export const BROKEN_PROJECT_REPAIRS = Object.freeze([
  { sourceId: 'dashboard-react', prompt: 'The project was deliberately given a syntax error and no longer builds. Diagnose and repair it without redesigning the application or removing features.' },
  { sourceId: 'dashboard-vanilla', prompt: 'The project was deliberately given a syntax error and no longer builds. Diagnose and repair it without redesigning the application or removing features.' },
  { sourceId: 'dashboard-vanilla-minimal', prompt: 'The project was deliberately given a syntax error and no longer builds. Diagnose and repair it without redesigning the application or removing features.' },
  { sourceId: 'dashboard-next', prompt: 'The project was deliberately given a syntax error and no longer builds. Diagnose and repair it without redesigning the application or removing features.' },
]);

export function validateSemanticRouterDogfoodMatrix() {
  const counts = new Map();
  for (const testCase of SEMANTIC_ROUTER_DOGFOOD_CASES) {
    counts.set(testCase.category, (counts.get(testCase.category) || 0) + 1);
  }
  counts.set('routine-follow-up', ROUTINE_FOLLOW_UPS.length);
  counts.set('broken-project-repair', BROKEN_PROJECT_REPAIRS.length);
  return Object.fromEntries(counts);
}

export function terminalObservationTimeoutMs(status, baseTimeoutMs, recoveryGraceMs = 5 * 60_000) {
  const timeoutRecovery = status?.routing?.deterministicRecovery?.reason
    === 'validate-files-after-model-timeout';
  return baseTimeoutMs + (timeoutRecovery ? recoveryGraceMs : 0);
}
