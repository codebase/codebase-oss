/**
 * The plan must be written for the scaffold that will actually be cloned.
 *
 * Real failure this guards: asked for a Minecraft-style game, the planner
 * produced React 18 + Vite, a TrailBase backend with auth and per-user save
 * collections, and a file tree of `/components/Canvas3D.jsx`,
 * `/systems/VoxelWorld.js`, `/utils/noise.js`. None of that exists in
 * scaffold-3d-voxel — vanilla JS, Vite, `src/world.js`, no backend. The user
 * approved one architecture and the build engine cloned another.
 *
 * The planner had no idea scaffolds existed and was explicitly told to "choose
 * the best technology for the project".
 */
import { describe, expect, it } from 'vitest';
import { scaffoldPlanContext } from '../services/scaffoldPlanContext.js';

describe('scaffoldPlanContext', () => {
  it('pins the stack so the plan cannot propose another', async () => {
    const ctx = await scaffoldPlanContext('scaffold-3d-voxel');
    expect(ctx).toContain('ALREADY CHOSEN');
    expect(ctx).toContain('scaffold-3d-voxel');
    expect(ctx).toMatch(/no React, no framework/);
    expect(ctx).toMatch(/Do NOT propose React/);
  });

  it('states the real file structure instead of letting the plan invent one', async () => {
    const ctx = await scaffoldPlanContext('scaffold-3d-voxel');
    // The files that actually exist…
    expect(ctx).toContain('src/world.js');
    expect(ctx).toContain('src/main.js');
    // …and an instruction not to fabricate a tree like /systems/VoxelWorld.js.
    expect(ctx).toContain('Do NOT invent a file tree');
  });

  it('keeps a game plan about gameplay and off backend architecture', async () => {
    const ctx = await scaffoldPlanContext('scaffold-3d-voxel');
    expect(ctx).toMatch(/This is a GAME/);
    expect(ctx).toMatch(/GAMEPLAY/);
    // The TrailBase auth + collections the bad plan invented.
    expect(ctx).toContain('None — frontend only.');
    expect(ctx).toMatch(/no image, model or audio FILES/i);
  });

  it('does not tell an app scaffold it is a game', async () => {
    const ctx = await scaffoldPlanContext('scaffold-next');
    expect(ctx).toContain('scaffold-next');
    expect(ctx).not.toMatch(/This is a GAME/);
    // An app may legitimately need a backend — the game-only rule must not leak.
    expect(ctx).not.toContain('None — frontend only.');
  });

  it('classifies vanilla browser storage as frontend-only persistence', async () => {
    const ctx = await scaffoldPlanContext('scaffold-vanilla');
    expect(ctx).toContain('localStorage, sessionStorage and IndexedDB are browser-side persistence');
    expect(ctx).toContain('Request TrailBase only when the user explicitly needs accounts');
  });

  it('forbids adding dependencies on a no-install scaffold', async () => {
    const ctx = await scaffoldPlanContext('scaffold-3d-arena');
    expect(ctx).toMatch(/no build step and installs nothing/);
  });

  it('returns nothing for an unknown scaffold so planning still works', async () => {
    expect(await scaffoldPlanContext('scaffold-nonsense')).toBe('');
    expect(await scaffoldPlanContext(null)).toBe('');
    expect(await scaffoldPlanContext(undefined)).toBe('');
  });

  it('covers every routable scaffold', async () => {
    const { SCAFFOLD_CATALOG } = await import('../services/scaffoldCatalog.js');
    for (const entry of SCAFFOLD_CATALOG) {
      const ctx = await scaffoldPlanContext(entry.id);
      expect(ctx, `${entry.id} produced no plan context`).toBeTruthy();
      expect(ctx, `${entry.id} does not name itself`).toContain(entry.id);
    }
  });
});
