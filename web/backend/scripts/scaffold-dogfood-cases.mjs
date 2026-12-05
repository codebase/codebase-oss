/**
 * Launch dogfood briefs.
 *
 * Every production scaffold gets one brief that exercises the behavior the
 * scaffold exists to support. The matrix runner sends the same brief to every
 * selected model so comparisons remain meaningful.
 */
export const SCAFFOLD_DOGFOOD_CASES = Object.freeze({
  'scaffold-vanilla': {
    name: 'Field Notes',
    prompt: 'Build Field Notes, a polished offline-first research notes app. Include a searchable note list, tags, create/edit/delete, favorite notes, a live word count, light/dark theme, and localStorage persistence. Use the existing vanilla scaffold architecture and its helpers. Make every control functional, responsive, keyboard accessible, and free of external runtime assets or web fonts.',
  },
  'scaffold-vanilla-minimal': {
    name: 'Tempo',
    prompt: 'Build Tempo, a focused interval timer for deep work. Include editable focus and break durations, start/pause/reset, a circular progress indicator, completed-session count, sound toggle, and localStorage persistence. Keep the minimal vanilla scaffold intentionally small, but make it polished, responsive, keyboard accessible, and fully functional without external runtime assets.',
  },
  'scaffold-react': {
    name: 'Release Deck',
    prompt: 'Build Release Deck, a responsive software release dashboard. Include summary metrics, searchable releases, status and environment filters, an interactive release detail panel, a create-release modal with validation, and persistent demo state. Use the existing React/Vite scaffold and installed UI libraries. Every interaction must work and the page must have strong desktop and mobile layouts without external runtime assets.',
  },
  'scaffold-next': {
    name: 'Northstar Studio',
    prompt: 'Build a production-quality multi-page site for Northstar Studio, a small product design agency. Include a strong home page, work index, detailed case-study route, services page, and contact form with client-side validation. Use the existing Next.js App Router scaffold, local or framework-provided assets only, responsive navigation, excellent typography, metadata, and accessible interactions. Do not invent testimonials, customer logos, awards, or unverifiable claims.',
  },
  // One Base scaffold; the brief carries the Payments recipe's intent.
  'scaffold-base': {
    name: 'Base Treasury',
    prompt: 'Build Base Treasury, a Base mainnet tip and treasury page for a small onchain team. Preserve the existing wagmi, viem and Base Account wiring. Include wallet connection, a tip flow with amount presets and a custom amount sent to the configured recipient, transaction state and BaseScan links, network state, and safe empty/error/disconnected states. Never fabricate a connected address or real balance. Make it launch-quality on desktop and mobile.',
  },
  'scaffold-game': {
    name: 'Prism Break',
    prompt: 'Build Prism Break, a genuinely playable neon arcade game in the existing vanilla game scaffold. The player steers a prism through moving gates, collects energy, builds a combo, and survives escalating waves. Include keyboard and touch controls, pause/restart, sound toggle, score and high-score persistence, instructions, and clear game-over feedback. Use original code-drawn graphics, strong game feel, and no external runtime assets.',
  },
  'scaffold-2d-platformer': {
    name: 'Rooftop Relay',
    prompt: 'Turn the existing 2D platformer scaffold into Rooftop Relay, a polished courier platformer. Add a clear objective, responsive movement and jumping, collectible packages, hazards, checkpoints, score/time HUD, pause/restart, keyboard and touch controls, and a satisfying complete/game-over loop. Reuse and extend the scaffold engine rather than replacing it. Use original code-drawn graphics and no external runtime assets.',
  },
  'scaffold-2d-shooter': {
    name: 'Vector Siege',
    prompt: 'Turn the existing 2D shooter scaffold into Vector Siege, a polished top-down survival shooter. Add responsive movement and aiming, visible projectiles and enemies, escalating waves, pickups, combo scoring, health HUD, pause/restart, keyboard and touch controls, and a clear game-over loop. Reuse the scaffold architecture, create original code-drawn graphics, and use no external runtime assets.',
  },
  'scaffold-3d-arena': {
    name: 'Core Arena',
    prompt: 'Turn the existing 3D arena scaffold into Core Arena, a polished third-person arena challenge. Add a clear playable objective, responsive movement, enemy drones, pickups, score and health HUD, pause/restart, keyboard and touch controls, and complete/game-over states. Preserve the existing Three.js engine and assets. Improve lighting, feedback, and framing without external runtime assets.',
  },
  'scaffold-3d-drive': {
    name: 'Night Circuit',
    prompt: 'Turn the existing 3D driving scaffold into Night Circuit, a polished checkpoint racing game. Add responsive driving, a visible track, timed checkpoints, speed and lap HUD, collision feedback, pause/restart, keyboard and touch controls, and finish/game-over states. Preserve and extend the scaffold engine. Use original code-drawn graphics and no external runtime assets.',
  },
  'scaffold-3d-fps': {
    name: 'Station Zero',
    prompt: 'Turn the existing 3D FPS scaffold into Station Zero, a polished compact survival mission. Add responsive first-person movement, aiming and shooting, visible enemies and projectiles, health/ammo/objective HUD, pickups, pause/restart, pointer-lock guidance, and complete/game-over states. Preserve the scaffold engine and use only original code-drawn or bundled assets.',
  },
  'scaffold-3d-physics': {
    name: 'Kinetic Lab',
    prompt: 'Turn the existing 3D physics scaffold into Kinetic Lab, a polished physics puzzle. The player launches an energy sphere through movable bumpers to activate three targets with limited attempts. Include responsive controls, trajectory feedback, target and attempt HUD, reset/next controls, touch support, and success/failure states. Preserve the physics engine and use no external runtime assets.',
  },
  'scaffold-3d-runner': {
    name: 'Solar Rush',
    prompt: 'Turn the existing 3D runner scaffold into Solar Rush, a polished endless runner through a solar array. Add responsive lane changing and jumping, obstacles, energy pickups, escalating speed, score/distance HUD, pause/restart, keyboard and touch controls, and a clear game-over loop. Preserve the scaffold engine and use original bundled or code-drawn graphics only.',
  },
  'scaffold-3d-space': {
    name: 'Nova Patrol',
    prompt: 'Turn the existing 3D space scaffold into Nova Patrol, a polished starfighter defense game. Add responsive flight and shooting, visible enemies and projectiles, shield and objective HUD, escalating waves, pickups, pause/restart, keyboard and touch controls, and complete/game-over states. Preserve the existing Three.js engine and use no external runtime assets.',
  },
  'scaffold-3d-tps': {
    name: 'Salvage Run',
    prompt: 'Turn the existing 3D third-person scaffold into Salvage Run, a polished robot salvage mission. Add responsive movement and camera, collectible salvage, enemy hazards, health/objective HUD, pause/restart, keyboard and touch controls, and complete/game-over states. Preserve and extend the scaffold engine. Improve feedback, lighting, and framing without external runtime assets.',
  },
});

export function dogfoodCaseFor(scaffoldId) {
  return SCAFFOLD_DOGFOOD_CASES[scaffoldId] || null;
}

