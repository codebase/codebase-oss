#!/usr/bin/env node
/**
 * Push Convex functions to the configured deployment.
 *
 * Wraps `convex dev --once` with the one bit of hygiene it can't do itself:
 * the CLI stats every entry under convex/ while bundling, so a single dangling
 * symlink aborts the whole push with a bare ENOENT that names the link and
 * nothing else. Dangling links show up under convex/ from tooling that expects
 * a sibling checkout layout; nothing on the host reads them, so pruning them is
 * always safe.
 *
 * Without this, adding a Convex function and forgetting the push leaves the UI
 * calling a function the deployment has never heard of — the client just gets
 * "Could not find public function for '<module>:<fn>'".
 */
import { spawnSync } from 'child_process';
import { existsSync, lstatSync, readdirSync, unlinkSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const webDir = dirname(dirname(fileURLToPath(import.meta.url)));
const convexDir = join(webDir, 'convex');

function pruneDanglingSymlinks(dir) {
  let pruned = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      // existsSync follows the link — false means the target is gone.
      if (!existsSync(path)) {
        unlinkSync(path);
        console.log(`convex-push: pruned dangling symlink ${path}`);
        pruned++;
      }
      continue;
    }
    // Recurse into real directories only; never follow a link out of the tree.
    if (entry.isDirectory() && lstatSync(path).isDirectory()) {
      pruned += pruneDanglingSymlinks(path);
    }
  }
  return pruned;
}

pruneDanglingSymlinks(convexDir);

const args = process.argv.slice(2);
const cli = join(webDir, 'node_modules', '.bin', 'convex');
const result = spawnSync(cli, args.length ? args : ['dev', '--once'], {
  cwd: webDir,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
