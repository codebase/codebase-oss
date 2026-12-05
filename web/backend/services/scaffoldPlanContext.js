/**
 * The scaffold facts a PLAN has to be written against.
 *
 * The plan used to be generated with no idea a scaffold existed. It was told to
 * "choose the best technology for the project", so for a Minecraft prompt it
 * proposed React 18 + Vite, a TrailBase backend with auth and per-user save
 * collections, and a file tree of `/components/Canvas3D.jsx`,
 * `/systems/VoxelWorld.js`, `/utils/noise.js` — none of which exist in
 * scaffold-3d-voxel, which is vanilla JS with `src/world.js` and no backend.
 *
 * The user then approved a plan describing one architecture and the build
 * engine cloned a different one, leaving the model to reconcile the two. The
 * scaffold has to be decided BEFORE the plan and stated INSIDE it.
 *
 * This module renders those facts as a prompt block: the stack (already
 * chosen), the real file layout, and the constraints the plan must respect.
 */
import { catalogEntry } from './scaffoldCatalog.js';
import { loadScaffoldManifest } from '../agent/scaffoldManifest.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('ScaffoldPlanContext');

/** Engine/stack sentence per framework, so the plan never proposes another. */
const STACK = {
  'vanilla-html-js': 'plain HTML, CSS and JavaScript — no framework, no build step',
  'threejs-vanilla': 'Three.js (vendored) with plain JavaScript and an import map — no framework, no build step, no npm install',
  'threejs-vite': 'Three.js with plain JavaScript, bundled by Vite — no React, no framework',
  'phaser-vite': 'Phaser 3 with plain JavaScript, bundled by Vite — no React, no framework',
  'react-vite': 'React with Vite',
  'nextjs-app-router': 'Next.js (App Router) with React',
  'nextjs-app-router-turborepo': 'Next.js (App Router) in a Turborepo monorepo',
};

/**
 * Build the plan-time context block for a scaffold.
 *
 * @param {string|null|undefined} scaffoldId
 * @returns {Promise<string>} markdown block, or '' when there is nothing to say
 */
export async function scaffoldPlanContext(scaffoldId) {
  const entry = catalogEntry(scaffoldId);
  if (!entry) return '';

  let manifest = null;
  try {
    manifest = await loadScaffoldManifest(scaffoldId);
  } catch (err) {
    // A missing manifest is not fatal — the catalog alone still pins the stack.
    log.warn('Could not load manifest for plan context', { scaffoldId, error: err.message });
  }

  const stack = STACK[manifest?.framework] || entry.label;
  const lines = [];

  lines.push(`## Starter template (ALREADY CHOSEN — do not propose another)`);
  lines.push('');
  lines.push(`This project will be built on **${entry.label}** (\`${entry.id}\`).`);
  lines.push(`Stack: ${stack}.`);
  lines.push('');

  if (manifest?.entryFiles?.length) {
    lines.push('It already exists as a working project with this structure:');
    lines.push('```');
    for (const f of manifest.entryFiles.filter((f) => !/^\.codebase|package\.json|tsconfig/.test(f))) {
      lines.push(f);
    }
    lines.push('```');
    lines.push('');
  }

  const rules = [];
  rules.push('The stack above is fixed. Do NOT propose React, Vue, Svelte, Next.js, a different engine, a bundler swap, or any npm package the starter does not already have.');
  rules.push('Do NOT invent a file tree. The "File Structure" section must describe changes to the files listed above — mainly the game/app entry — plus any NEW modules that genuinely need to exist.');

  if (entry.kind === 'game') {
    rules.push('This is a GAME. Write the plan about GAMEPLAY — the loop, the win/lose condition, controls, progression, difficulty, feel and art direction. Do not write it about application architecture.');
    rules.push('The engine, render loop, input handling, sound and scoring are already implemented in the starter. Do not plan to build them.');
    rules.push('Persistence is client-side (`src/hiscore.js`, localStorage). The "Backend Requirements" section must be exactly "None — frontend only." unless the user explicitly asked for user accounts, multiplayer or server-side saves.');
    rules.push('There are no image, model or audio FILES and none can be added. All visuals are generated in code (geometry, procedurally painted canvas textures) and all audio is synthesised. Never plan around downloaded or uploaded assets.');
  }

  if (manifest?.framework === 'vanilla-html-js') {
    rules.push('localStorage, sessionStorage and IndexedDB are browser-side persistence, not backend requirements. When those are sufficient, the "Backend Requirements" section must be exactly "None — frontend only." Request TrailBase only when the user explicitly needs accounts, shared multi-user data, uploads or server-side persistence.');
  }

  if (manifest && manifest.needsInstall === false) {
    rules.push('This starter has no build step and installs nothing — the plan must not add dependencies.');
  }

  lines.push('Rules for this plan:');
  for (const r of rules) lines.push(`- ${r}`);

  return lines.join('\n');
}
