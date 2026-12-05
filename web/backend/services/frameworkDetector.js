/**
 * Framework Detector — infer framework + build output layout from a project
 * directory.
 *
 * Shared foundation for Q-8 one-click deploy: Vercel, Netlify, and the
 * eventual Codebase Hosting target all need the same two pieces of info
 * before they can deploy a build artifact:
 *
 *   1. Which framework preset to apply (affects routing, redirects, SSR).
 *   2. Where the static output lives on disk after `npm run build`.
 *
 * Signals are layered from most-specific (config files) to least-specific
 * (package.json hints, then root index.html) and short-circuit on the
 * first definitive match. Detection is read-only — we never mutate the
 * project on disk.
 *
 * Output shape is flat and provider-neutral. Each provider adapter maps
 * `framework` → its own preset string.
 */
import fs from 'fs/promises';
import path from 'path';

/**
 * @typedef {'nextjs' | 'vite' | 'create-react-app' | 'astro' | 'static' | 'unknown'} Framework
 *
 * @typedef {object} DetectionResult
 * @property {Framework} framework
 * @property {string | null} outputDir      - Relative path to build output (e.g. 'dist'), or null if unknown.
 * @property {boolean} usesSsr              - True if the framework ships server-rendered routes by default.
 * @property {string | null} buildCommand   - Preferred `npm run <x>` command, or null if none defined.
 * @property {string[] } signals            - Human-readable list of files / fields that drove the decision.
 */

const CONFIG_FILES = {
  nextjs: ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs'],
  vite: ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.cjs'],
  astro: ['astro.config.js', 'astro.config.mjs', 'astro.config.ts'],
};

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function firstExisting(projectDir, names) {
  for (const name of names) {
    if (await exists(path.join(projectDir, name))) return name;
  }
  return null;
}

async function readPackageJson(projectDir) {
  try {
    const raw = await fs.readFile(path.join(projectDir, 'package.json'), 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Does the Next.js project opt into static export?
 *
 * Next 13+ uses `output: 'export'` in `next.config.*`; older projects used
 * a `next export` build script. Either signal flips the project from SSR
 * to static and changes the output directory from `.next` to `out`.
 */
async function nextUsesStaticExport(projectDir, pkg) {
  const configName = await firstExisting(projectDir, CONFIG_FILES.nextjs);
  if (configName) {
    try {
      const content = await fs.readFile(path.join(projectDir, configName), 'utf-8');
      if (/output\s*:\s*['"`]export['"`]/.test(content)) return true;
    } catch { /* ignore */ }
  }
  const scripts = pkg?.scripts || {};
  if (typeof scripts.build === 'string' && /\bnext\s+export\b/.test(scripts.build)) return true;
  if (typeof scripts.export === 'string' && /\bnext\s+export\b/.test(scripts.export)) return true;
  return false;
}

/**
 * Detect the framework and output directory for a project.
 *
 * @param {string} projectDir - Absolute path to the project root.
 * @returns {Promise<DetectionResult>}
 */
export async function detectFramework(projectDir) {
  const pkg = await readPackageJson(projectDir);
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  const scripts = pkg?.scripts || {};
  const signals = [];

  // Next.js — config file OR `next` dependency
  const nextConfig = await firstExisting(projectDir, CONFIG_FILES.nextjs);
  if (nextConfig || deps.next) {
    if (nextConfig) signals.push(nextConfig);
    if (deps.next) signals.push('package.json:dependencies.next');
    const staticExport = await nextUsesStaticExport(projectDir, pkg);
    return {
      framework: 'nextjs',
      outputDir: staticExport ? 'out' : '.next',
      usesSsr: !staticExport,
      buildCommand: scripts.build ? 'build' : null,
      signals,
    };
  }

  // Astro — config file OR `astro` dependency
  const astroConfig = await firstExisting(projectDir, CONFIG_FILES.astro);
  if (astroConfig || deps.astro) {
    if (astroConfig) signals.push(astroConfig);
    if (deps.astro) signals.push('package.json:dependencies.astro');
    return {
      framework: 'astro',
      outputDir: 'dist',
      usesSsr: false,
      buildCommand: scripts.build ? 'build' : null,
      signals,
    };
  }

  // Vite — config file OR `vite` dependency
  const viteConfig = await firstExisting(projectDir, CONFIG_FILES.vite);
  if (viteConfig || deps.vite) {
    if (viteConfig) signals.push(viteConfig);
    if (deps.vite) signals.push('package.json:devDependencies.vite');
    return {
      framework: 'vite',
      outputDir: 'dist',
      usesSsr: false,
      buildCommand: scripts.build ? 'build' : null,
      signals,
    };
  }

  // Create React App — `react-scripts` dependency
  if (deps['react-scripts']) {
    signals.push('package.json:dependencies.react-scripts');
    return {
      framework: 'create-react-app',
      outputDir: 'build',
      usesSsr: false,
      buildCommand: scripts.build ? 'build' : null,
      signals,
    };
  }

  // Static site — root index.html, no framework signals
  if (await exists(path.join(projectDir, 'index.html'))) {
    signals.push('index.html');
    return {
      framework: 'static',
      outputDir: '.',
      usesSsr: false,
      buildCommand: null,
      signals,
    };
  }

  return {
    framework: 'unknown',
    outputDir: null,
    usesSsr: false,
    buildCommand: null,
    signals,
  };
}

/**
 * Map a detection result to the preset strings used by each deploy provider.
 *
 * @param {Framework} framework
 * @returns {{ vercel: string | null, netlify: string | null }}
 */
export function providerPresets(framework) {
  switch (framework) {
    case 'nextjs':          return { vercel: 'nextjs', netlify: 'next' };
    case 'vite':            return { vercel: 'vite', netlify: 'vite' };
    case 'create-react-app':return { vercel: 'create-react-app', netlify: 'create-react-app' };
    case 'astro':           return { vercel: 'astro', netlify: 'astro' };
    case 'static':          return { vercel: null, netlify: null };
    default:                return { vercel: null, netlify: null };
  }
}
