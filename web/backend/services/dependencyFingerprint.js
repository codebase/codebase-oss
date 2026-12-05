import { createHash } from 'crypto';
import path from 'path';

export const DEPENDENCY_FINGERPRINT_FILE = path.join('.codebase', 'deps-fingerprint.json');

const DEPENDENCY_INPUTS = [
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
];

export function packageDeclaresDependencies(pkg = {}) {
  return [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ].some((section) => Object.keys(pkg?.[section] || {}).length > 0);
}

function declaredInstallDependencies(pkg = {}) {
  return [
    ...Object.keys(pkg?.dependencies || {}),
    ...Object.keys(pkg?.devDependencies || {}),
  ];
}

function packageInstallPath(nodeModulesDir, packageName) {
  return path.join(nodeModulesDir, ...String(packageName || '').split('/').filter(Boolean));
}

async function hasMissingDeclaredInstallDependencies(projectDir, pkg = {}) {
  const { promises: fs } = await import('fs');
  const nodeModulesDir = path.join(projectDir, 'node_modules');
  for (const packageName of declaredInstallDependencies(pkg)) {
    const packageDir = packageInstallPath(nodeModulesDir, packageName);
    const exists = await fs.access(packageDir).then(() => true).catch(() => false);
    if (!exists) return true;
  }
  return false;
}

export async function computeDependencyFingerprint(projectDir) {
  const { promises: fs } = await import('fs');
  const hash = createHash('sha256');
  let sawPackageJson = false;

  for (const rel of DEPENDENCY_INPUTS) {
    const abs = path.join(projectDir, rel);
    let content;
    try {
      content = await fs.readFile(abs);
    } catch {
      continue;
    }
    if (rel === 'package.json') sawPackageJson = true;
    hash.update(rel);
    hash.update('\0');
    hash.update(content);
    hash.update('\0');
  }

  return sawPackageJson ? hash.digest('hex') : null;
}

export async function readStoredDependencyFingerprint(projectDir) {
  const { promises: fs } = await import('fs');
  try {
    const raw = await fs.readFile(path.join(projectDir, DEPENDENCY_FINGERPRINT_FILE), 'utf-8');
    const parsed = JSON.parse(raw);
    return typeof parsed.fingerprint === 'string' ? parsed.fingerprint : null;
  } catch {
    return null;
  }
}

export async function writeDependencyFingerprint(projectDir, { source = 'build' } = {}) {
  const fingerprint = await computeDependencyFingerprint(projectDir);
  if (!fingerprint) return null;

  const { promises: fs } = await import('fs');
  const outPath = path.join(projectDir, DEPENDENCY_FINGERPRINT_FILE);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(
    outPath,
    `${JSON.stringify({
      version: 1,
      fingerprint,
      source,
      generatedAt: new Date().toISOString(),
    }, null, 2)}\n`,
    'utf-8',
  );
  return fingerprint;
}

export async function shouldInstallDependencies(projectDir, { forceInstall = false } = {}) {
  if (forceInstall) return true;

  const current = await computeDependencyFingerprint(projectDir);
  if (!current) return false;

  const { promises: fs } = await import('fs');
  const pkg = await fs.readFile(path.join(projectDir, 'package.json'), 'utf-8')
    .then((raw) => JSON.parse(raw))
    .catch(() => null);
  if (!packageDeclaresDependencies(pkg)) return false;

  const hasNodeModules = await fs.access(path.join(projectDir, 'node_modules')).then(() => true).catch(() => false);
  if (!hasNodeModules) return true;

  if (await hasMissingDeclaredInstallDependencies(projectDir, pkg)) return true;

  const stored = await readStoredDependencyFingerprint(projectDir);
  return stored !== current;
}
