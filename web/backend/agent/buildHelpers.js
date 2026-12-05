/**
 * Build Helpers — Shared low-level utilities for the native agent build pipeline.
 *
 * Extracted from nativeStreamProcessor.js so that buildEventProcessor and
 * buildRepairLoop can import them without creating circular dependencies.
 */
import path from 'path';
import { projectService } from '../services/projectService.js';
import { createLogger } from '../lib/logger.js';
import { isBaseScaffold } from '../services/scaffoldResolver.js';
import { isUntouchedStarter } from './starterFiles.js';

const log = createLogger('BuildHelpers');

const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.wav', '.ogg', '.zip', '.tar', '.gz', '.pdf', '.exe', '.dll', '.so', '.dylib']);
const MAX_WS_CONTENT_KB = 500;

function isMinimalReactStarterRoot(source) {
  const normalized = String(source || '').replace(/\s+/g, ' ').trim();
  return normalized.length <= 500
    && !/^\s*import\s/m.test(source)
    && /<main\b[^>]*\bh-screen\b[^>]*>/i.test(source)
    && /<h1\b[^>]*>\s*CodeBase\s*<\/h1>/i.test(source)
    && !/<(?:nav|section|form|button|input|a)\b/i.test(source);
}

/**
 * Read file content from disk for inclusion in file-created WS events.
 * Returns null for binary/oversized files to avoid flooding the WebSocket.
 */
export async function readFileContentForWs(projectDir, relativePath) {
  try {
    const ext = path.extname(relativePath).toLowerCase();
    if (BINARY_EXTS.has(ext)) return null;

    const fullPath = path.join(projectDir, relativePath);
    const { promises: fs } = await import('fs');
    const stat = await fs.stat(fullPath);
    if (stat.size > MAX_WS_CONTENT_KB * 1024) return null;

    return await fs.readFile(fullPath, 'utf-8');
  } catch {
    return null;
  }
}

/**
 * Walk a project directory and return the set of newly-created files
 * since the last call (per-session). Seeds session.knownFiles on first call.
 */
export async function detectNewFiles(session) {
  const { promises: fs } = await import('fs');
  const projectDir = session.projectDir;
  if (!projectDir) return [];

  const currentFiles = new Set();
  try {
    const walk = async (dir, prefix = '') => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'AGENTS.md' || entry.name === 'plan.md') continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isFile()) {
          currentFiles.add(rel);
        } else if (entry.isDirectory()) {
          await walk(path.join(dir, entry.name), rel);
        }
      }
    };
    await walk(projectDir);
  } catch {
    return [];
  }

  if (!session.knownFiles) {
    session.knownFiles = currentFiles;
    return [];
  }

  const newFiles = [];
  for (const file of currentFiles) {
    if (!session.knownFiles.has(file)) {
      newFiles.push(file);
    }
  }
  session.knownFiles = currentFiles;
  return newFiles;
}

/**
 * Normalize a file path — may be absolute, relative, or contain projectDir.
 */
export function normalizePath(projectDir, filePath) {
  if (path.isAbsolute(filePath)) {
    if (filePath.startsWith(projectDir)) {
      return {
        relativePath: path.relative(projectDir, filePath),
        fullPath: filePath,
      };
    }
    return { relativePath: path.basename(filePath), fullPath: filePath };
  }
  if (filePath.includes(projectDir.replace(/^\//, ''))) {
    const idx = filePath.lastIndexOf(path.basename(projectDir));
    const afterDir = filePath.slice(idx + path.basename(projectDir).length + 1);
    return {
      relativePath: afterDir || path.basename(filePath),
      fullPath: path.join(projectDir, afterDir || path.basename(filePath)),
    };
  }
  return { relativePath: filePath, fullPath: path.join(projectDir, filePath) };
}

/**
 * Track a file written by the agent into projectService.
 */
export async function trackFileFromDisk(projectDir, projectId, rawPath) {
  try {
    const { relativePath, fullPath } = normalizePath(projectDir, rawPath);
    const { promises: fs } = await import('fs');
    const stat = await fs.stat(fullPath);

    const fileInfo = {
      name: path.basename(relativePath),
      path: relativePath,
      fullPath,
      size: stat.size,
      createdAt: new Date().toISOString(),
    };

    const project = projectService.getProjectById(projectId);
    if (project) {
      const existing = project.files.findIndex(f => f.path === relativePath);
      if (existing >= 0) {
        project.files[existing] = fileInfo;
      } else {
        project.files.push(fileInfo);
      }
      await projectService.saveProjectMetadata(project);
    }
  } catch (error) {
    log.warn('Could not track file', { error: error.message });
  }
}

/**
 * Refresh the full file list from disk.
 */
export async function refreshProjectFiles(projectDir, projectId) {
  try {
    const { promises: fs } = await import('fs');
    const files = [];

    const walk = async (dir, prefix = '') => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
        const fullPath = path.join(dir, entry.name);

        if (entry.isFile()) {
          const stat = await fs.stat(fullPath);
          files.push({
            name: entry.name,
            path: relativePath,
            fullPath,
            size: stat.size,
            createdAt: stat.birthtime.toISOString(),
          });
        } else if (entry.isDirectory()) {
          await walk(fullPath, relativePath);
        }
      }
    };

    await walk(projectDir);

    const project = projectService.getProjectById(projectId);
    if (project) {
      project.files = files;
      await projectService.saveProjectMetadata(project);
    }

    return files;
  } catch (error) {
    log.warn('Error refreshing files', { error: error.message });
    return [];
  }
}

/**
 * Describe a shell command in human terms for the build timeline.
 */
export function describeCommand(cmd) {
  if (!cmd) return null;

  const catMatch = cmd.match(/>\s*([^\s'">]+\.\w+)/);
  if (catMatch) return `Writing ${catMatch[1].split('/').pop()}`;

  if (cmd.includes('mkdir')) return 'Setting up directories';
  if (cmd.includes('npm install') || cmd.includes('npm i ')) return 'Installing dependencies';
  if (cmd.includes('git init')) return 'Initializing repository';
  if (cmd.includes('git add') || cmd.includes('git commit')) return null;
  if (/^\s*(ls|pwd|cd)\b/.test(cmd)) return null;
  if (cmd.includes('chmod')) return null;

  const cpMatch = cmd.match(/(?:cp|mv)\s+.*\s+([^\s]+)$/);
  if (cpMatch) return `Moving ${cpMatch[1].split('/').pop()}`;

  const inner = cmd.replace(/^\/usr\/bin\/\w+\s+-lc\s+['"]?/, '').replace(/['"]$/, '').trim();
  if (inner.length < 60 && inner.length > 3) return `Running: ${inner}`;

  return null;
}

/**
 * Basic validation of the built project.
 */
export async function validateBuild(projectDir, files, projectType = 'static') {
  const warnings = [];
  const { promises: fsp } = await import('fs');

  // Node backend: check for server entry, no HTML needed
  if (projectType === 'node-backend') {
    const hasPackageJson = files.some(f => f.name === 'package.json');
    const hasServerFile = files.some(f => /^(server|app|index|main)\.(js|mjs|ts)$/.test(f.name));
    if (!hasPackageJson && !hasServerFile) {
      warnings.push('No package.json or server entry file found');
      return { valid: false, warnings };
    }
    return { valid: true, warnings };
  }

  // Next.js: proxy-mode preview runs `next dev` directly off the source.
  // Never produces root *.html and the .next/ build output is excluded
  // from the file scanner anyway. Validate by entry-point existence.
  // Supports both flat layouts (`app/page.tsx`) and monorepo
  // layouts (`apps/<name>/app/page.tsx`).
  if (projectType === 'nextjs') {
    const sourceFiles = files.filter((file) =>
      /\.(?:[cm]?[jt]sx?)$/.test(file.path)
      && !file.path.endsWith('.d.ts')
      && !file.path.startsWith('.next/')
      && !file.path.startsWith('node_modules/'),
    );
    if (sourceFiles.length > 0) {
      const ts = await import('typescript');
      for (const file of sourceFiles) {
        let parsed;
        try {
          const source = await fsp.readFile(path.join(projectDir, file.path), 'utf-8');
          const scriptKind = file.path.endsWith('.tsx')
            ? ts.ScriptKind.TSX
            : file.path.endsWith('.jsx')
              ? ts.ScriptKind.JSX
              : file.path.endsWith('.ts')
                ? ts.ScriptKind.TS
                : ts.ScriptKind.JS;
          parsed = ts.createSourceFile(
            file.path,
            source,
            ts.ScriptTarget.ES2022,
            false,
            scriptKind,
          );
        } catch (error) {
          if (error?.code === 'ENOENT') continue;
          throw error;
        }
        const syntaxError = parsed.parseDiagnostics?.find((diagnostic) =>
          diagnostic.category === ts.DiagnosticCategory.Error);
        if (syntaxError) {
          const message = ts.flattenDiagnosticMessageText(syntaxError.messageText, '\n');
          const location = syntaxError.file && typeof syntaxError.start === 'number'
            ? syntaxError.file.getLineAndCharacterOfPosition(syntaxError.start)
            : null;
          warnings.push(
            `${file.path}${location ? `:${location.line + 1}:${location.character + 1}` : ''} has invalid syntax: ${message}`,
          );
          return { valid: false, warnings };
        }
      }
    }

    // App router (Next 13+): app/page.tsx + app/layout.tsx, optionally
    // route-grouped under (group)/page.tsx. Monorepo variant places
    // them under apps/<n>/.
    const hasAppPage = files.some(f =>
      f.path === 'app/page.tsx' ||
      f.path === 'app/page.jsx' ||
      /^app\/\([^)]+\)\/page\.(tsx|jsx)$/.test(f.path) ||
      /^apps\/[^/]+\/app\/page\.(tsx|jsx)$/.test(f.path) ||
      /^apps\/[^/]+\/app\/\([^)]+\)\/page\.(tsx|jsx)$/.test(f.path),
    );
    const hasLayout = files.some(f =>
      f.path === 'app/layout.tsx' ||
      f.path === 'app/layout.jsx' ||
      /^apps\/[^/]+\/app\/layout\.(tsx|jsx)$/.test(f.path),
    );
    // Pages router (still supported in current Next versions): the model
    // commonly emits pages/index.{tsx,jsx,js} or pages/_app.* without an
    // app/ directory. Refusing to recognize it produced false "No
    // dist/index.html" warnings on perfectly valid Next.js projects and
    // tripped the repair loop. Monorepo variant included.
    const hasPagesEntry = files.some(f =>
      /^pages\/(index|_app)\.(tsx|jsx|js)$/.test(f.path) ||
      /^apps\/[^/]+\/pages\/(index|_app)\.(tsx|jsx|js)$/.test(f.path),
    );
    if (!hasAppPage && !hasLayout && !hasPagesEntry) {
      warnings.push('No app/page.tsx, app/layout.tsx, or pages/index.* found — Next.js entry point is missing');
      return { valid: false, warnings };
    }

    const nextStarterPage = files.find((file) => /^app\/page\.(?:tsx|jsx)$/.test(file.path));
    if (nextStarterPage) {
      try {
        // The scaffold's starter fingerprint decides (agent/starterFiles.js);
        // the copy match below only serves projects created before it existed.
        const fingerprinted = await isUntouchedStarter(projectDir, nextStarterPage.path);
        const source = await fsp.readFile(path.join(projectDir, nextStarterPage.path), 'utf-8');
        if (
          fingerprinted === true
          || (fingerprinted === null
            && source.includes('<Checklist />')
            && source.includes('Work in progress across the team.'))
        ) {
          warnings.push(
            `The default Next.js starter is still the root page — replace ${nextStarterPage.path} with the requested experience before completing the build`,
          );
          return { valid: false, warnings };
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }

    // Curated Base scaffolds require WagmiProvider and React Query above the
    // page tree. Keeping app/providers.tsx while dropping its layout wrapper
    // passes typechecking but crashes as soon as a Wagmi hook renders.
    try {
      const manifest = JSON.parse(
        await fsp.readFile(path.join(projectDir, '.codebase', 'scaffold-manifest.json'), 'utf-8'),
      );
      if (isBaseScaffold(manifest?.scaffoldId)) {
        const layout = await fsp.readFile(path.join(projectDir, 'app', 'layout.tsx'), 'utf-8');
        if (!/<Providers(?:\s|>)/.test(layout) || !/<\/Providers>/.test(layout)) {
          warnings.push(
            'Base App wallet context is missing — wrap {children} with <Providers> in app/layout.tsx so Wagmi hooks have a WagmiProvider',
          );
          return { valid: false, warnings };
        }
      }
    } catch {
      // Generic Next projects do not carry this Base-scaffold contract.
    }

    return { valid: true, warnings };
  }

  // Built frontend / fullstack: check dist/index.html first
  if (projectType === 'built-frontend' || projectType === 'fullstack') {
    try {
      const distIndex = path.join(projectDir, 'dist', 'index.html');
      await fsp.access(distIndex);
      const html = await fsp.readFile(distIndex, 'utf-8');
      if (!html.includes('<html') && !html.includes('<!DOCTYPE')) {
        warnings.push('dist/index.html is missing <html> or <!DOCTYPE>');
      }
      // Verify hashed asset references in dist/index.html actually exist
      const distDir = path.join(projectDir, 'dist');
      const cssRefs = [...html.matchAll(/href="([^"]+\.css)"/g)].map(m => m[1]);
      const jsRefs = [...html.matchAll(/src="([^"]+\.js)"/g)].map(m => m[1]);
      const localRefs = [...cssRefs, ...jsRefs].filter(ref => !ref.startsWith('http'));
      for (const ref of localRefs) {
        const clean = ref.replace(/^\.\//, '');
        const refPath = path.join(distDir, clean);
        const exists = await fsp.access(refPath).then(() => true).catch(() => false);
        if (!exists) {
          warnings.push(`dist/index.html references "${ref}" but file is missing — build output may be stale`);
        }
      }
      const reactApp = files.find((file) => file.path === 'src/App.tsx');
      if (reactApp) {
        const fingerprinted = await isUntouchedStarter(projectDir, reactApp.path);
        const source = await fsp.readFile(path.join(projectDir, reactApp.path), 'utf-8');
        if (
          fingerprinted === true
          || (
            fingerprinted === null
            && source.includes('const APP_NAME = "Starter"')
            && source.includes('<Checklist />')
          )
          || isMinimalReactStarterRoot(source)
        ) {
          warnings.push(
            'The default React starter is still the root app — replace src/App.tsx with the requested experience before completing the build',
          );
        }
      }
      // For fullstack, also check server entry exists
      if (projectType === 'fullstack') {
        const hasServerFile = files.some(f => /^(server|app|index|main)\.(js|mjs|ts)$/.test(f.name));
        if (!hasServerFile) {
          warnings.push('No server entry file found for fullstack project');
        }
      }
      return { valid: warnings.length === 0, warnings };
    } catch {
      // No dist/ — for built-frontend, the build probably failed.
      // Don't fall back to checking root index.html — it has dev refs
      // (like /src/main.jsx) that don't exist in the built output.
      if (projectType === 'built-frontend') {
        warnings.push('No dist/index.html found — build step may have failed');
        return { valid: false, warnings };
      }
    }
  }

  // Static validation — only for static projects (not bundled)
  const htmlFiles = files.filter(f => f.name.endsWith('.html') && !f.path.startsWith('dist/'));
  if (htmlFiles.length === 0) {
    warnings.push('No HTML files generated — the project may not render');
    return { valid: false, warnings };
  }

  const indexFile = files.find(f => f.path === 'index.html') || htmlFiles[0];
  try {
    const html = await fsp.readFile(path.join(projectDir, indexFile.path), 'utf-8');

    if (!html.includes('<html') && !html.includes('<!DOCTYPE')) {
      warnings.push(`${indexFile.name} is missing <html> or <!DOCTYPE> — may not render correctly`);
    }

    // The vanilla SPA scaffold can be technically healthy while still
    // opening on its untouched demo home. That is a false-success build:
    // the requested feature may exist on another hash route, but the user
    // sees starter copy first. Force a repair turn when the exact scaffold
    // marker survives on the root page.
    const starterHome = files.find((file) => file.path === 'src/pages/home.js');
    if (starterHome) {
      const fingerprinted = await isUntouchedStarter(projectDir, starterHome.path);
      const starterSource = await fsp.readFile(path.join(projectDir, starterHome.path), 'utf-8');
      if (
        fingerprinted === true
        || (fingerprinted === null && starterSource.includes("'starter.items'") && starterSource.includes("'Overview'"))
      ) {
        warnings.push('The default vanilla starter is still the root page — replace src/pages/home.js with the requested experience before completing the build');
      }
    }

    // Only check refs for static projects — bundled projects use hashed filenames
    // that are only valid inside dist/
    if (projectType === 'static') {
      const cssRefs = [...html.matchAll(/href="([^"]+\.css)"/g)].map(m => m[1]);
      const jsRefs = [...html.matchAll(/src="([^"]+\.js)"/g)].map(m => m[1]);
      const allRefs = [...cssRefs, ...jsRefs].filter(ref => !ref.startsWith('http'));

      const fileNames = new Set(files.map(f => f.path));
      for (const ref of allRefs) {
        const clean = ref.replace(/^\.\//, '');
        if (!fileNames.has(clean)) {
          warnings.push(`${indexFile.name} references "${ref}" but that file wasn't created`);
        }
      }
    }

    for (const file of files) {
      if (file.size === 0 && !file.name.startsWith('.')) {
        warnings.push(`${file.name} is empty (0 bytes)`);
      } else if (file.name.endsWith('.html') && file.size > 0 && file.size < 50) {
        warnings.push(`${file.name} is only ${file.size} bytes — may be incomplete`);
      }
    }
  } catch (err) {
    warnings.push(`Could not validate ${indexFile.name}: ${err.message}`);
  }

  return { valid: warnings.length === 0, warnings };
}

/**
 * Ensure projectDir has its own .git. If not, initialize one and seed it
 * with a recovery commit of the current on-disk state. Prevents git from
 * walking upward into a parent repo — a past scaffold bug let build
 * commits land in the monorepo root with diffs that would have deleted
 * everything outside the scaffold. Projects scaffolded before that fix
 * are missing .git; this heals them in place on next touch.
 * Returns true if a heal occurred, false if the repo was already present.
 */
async function ensureProjectRepo(projectDir) {
  const { promises: fsp } = await import('fs');
  try {
    await fsp.access(path.join(projectDir, '.git'));
    return false;
  } catch {
    // fall through to heal
  }
  try {
    const { execFileSync } = await import('child_process');
    const env = [
      '-c', 'user.name=Codebase',
      '-c', 'user.email=bot@codebase.design',
    ];
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: projectDir, stdio: 'pipe', timeout: 10_000 });
    execFileSync('git', [...env, 'add', '-A'], { cwd: projectDir, stdio: 'pipe', timeout: 15_000 });
    execFileSync(
      'git',
      [...env, 'commit', '-q', '-m', 'recover: initialize missing project repo', '--allow-empty'],
      { cwd: projectDir, stdio: 'pipe', timeout: 15_000 },
    );
    log.warn('Self-healed missing .git for existing project', { projectDir: path.basename(projectDir) });
    return true;
  } catch (err) {
    log.warn('Self-heal of missing project repo failed', { error: err.message });
    return false;
  }
}

/**
 * Git commit all changes inside the project.
 *
 * Safety: asserts the resolved `.git` directory lives INSIDE projectDir
 * before running any git command. Without this guard, if `projectDir`
 * has no `.git` of its own (e.g. scaffoldProject forgot to init), git
 * walks up the filesystem, finds the main app repo, and commits the
 * scaffold diff there. That's how "scaffold: scaffold-X" auto-commits
 * ended up on the main branch and deleted dev's in-flight work.
 * ensureProjectRepo (called first) is the primary heal; this rev-parse
 * assertion is the belt-and-suspenders defense in case that ever fails.
 */
export async function gitCommit(projectDir, message) {
  await ensureProjectRepo(projectDir);
  try {
    const { execSync, execFileSync } = await import('child_process');

    // Verify the git repo that would receive this commit is projectDir,
    // not an ancestor. `git rev-parse --git-dir` returns the path to
    // `.git` (absolute when outside cwd). If it doesn't resolve to
    // `<projectDir>/.git`, bail.
    let gitDir;
    try {
      gitDir = execSync('git rev-parse --git-dir', {
        cwd: projectDir, encoding: 'utf-8', timeout: 3_000, stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      log.warn('Git commit skipped — no git repo in project dir', { projectDir: path.basename(projectDir) });
      return;
    }
    const resolvedGitDir = path.isAbsolute(gitDir) ? gitDir : path.resolve(projectDir, gitDir);
    const expectedGitDir = path.resolve(projectDir, '.git');
    if (resolvedGitDir !== expectedGitDir) {
      log.warn('Git commit refused — resolved .git is outside projectDir', {
        projectDir: path.basename(projectDir),
        resolvedGitDir,
        expectedGitDir,
      });
      return;
    }

    execSync('git config user.name "Codebase" 2>/dev/null; git config user.email "bot@codebase.design" 2>/dev/null', {
      cwd: projectDir, stdio: 'ignore', timeout: 5_000,
    });
    execFileSync('git', ['add', '-A'], { cwd: projectDir, stdio: 'ignore', timeout: 10_000 });
    execFileSync('git', ['commit', '-m', message, '--allow-empty'], { cwd: projectDir, stdio: 'ignore', timeout: 10_000 });
    log.info('Git commit', { projectDir: path.basename(projectDir), message });
  } catch (err) {
    log.warn('Git commit failed (non-critical)', { error: err.message });
  }
}

/**
 * Git rollback to previous commit.
 */
export async function gitRollback(projectDir) {
  await ensureProjectRepo(projectDir);
  try {
    const { execSync } = await import('child_process');
    const count = execSync('git rev-list --count HEAD', { cwd: projectDir, encoding: 'utf-8', timeout: 5_000 }).trim();
    if (parseInt(count, 10) < 2) {
      log.warn('Git rollback skipped — only one commit exists');
      return false;
    }
    execSync('git reset --hard HEAD~1', { cwd: projectDir, stdio: 'ignore', timeout: 10_000 });
    log.info('Git rollback', { projectDir: path.basename(projectDir) });
    return true;
  } catch (err) {
    log.warn('Git rollback failed', { error: err.message });
    return false;
  }
}
