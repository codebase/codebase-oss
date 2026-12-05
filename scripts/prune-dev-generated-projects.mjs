#!/usr/bin/env node

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEFAULT_RETENTION_HOURS = 24;
const DEFAULT_NAMESPACES = ['admin', 'router-qa'];

function parseArgs(argv) {
  const args = {
    apply: false,
    root: process.env.GENERATED_PROJECTS_DIR || '',
    namespaces: process.env.DEV_PROJECT_RETENTION_NAMESPACES || DEFAULT_NAMESPACES.join(','),
    olderThanHours: process.env.DEV_PROJECT_RETENTION_HOURS || DEFAULT_RETENTION_HOURS,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--apply') args.apply = true;
    else if (value === '--root') args.root = argv[++index] || '';
    else if (value === '--namespaces') args.namespaces = argv[++index] || '';
    else if (value === '--older-than-hours') args.olderThanHours = argv[++index] || '';
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
  return args;
}

function usage() {
  return [
    'Usage: node scripts/prune-dev-generated-projects.mjs --root PATH [options]',
    '',
    'Options:',
    '  --namespaces LIST       Comma-separated direct child namespaces',
    '  --older-than-hours N     Remove project directories older than N hours',
    '  --apply                  Delete candidates (default is dry-run)',
    '  --help                   Show this help',
    '',
    'Destructive execution is refused unless CODEBASE_ENVIRONMENT=development.',
  ].join('\n');
}

function normalizeOptions(input) {
  const root = path.resolve(String(input.root || '').trim());
  if (!input.root || path.basename(root) !== 'generated-projects') {
    throw new Error('--root must name a generated-projects directory');
  }
  const namespaces = String(input.namespaces || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (namespaces.length === 0) throw new Error('At least one namespace is required');
  for (const namespace of namespaces) {
    if (!/^[a-zA-Z0-9_-]+$/.test(namespace)) {
      throw new Error(`Unsafe namespace: ${namespace}`);
    }
  }
  const olderThanHours = Number(input.olderThanHours);
  if (!Number.isFinite(olderThanHours) || olderThanHours < 1) {
    throw new Error('--older-than-hours must be at least 1');
  }
  return {
    root,
    namespaces: [...new Set(namespaces)],
    olderThanHours,
    apply: input.apply === true,
  };
}

export async function pruneDevGeneratedProjects(input, {
  now = Date.now(),
  environment = process.env.CODEBASE_ENVIRONMENT,
} = {}) {
  const options = normalizeOptions(input);
  if (options.apply && environment !== 'development') {
    throw new Error('Refusing --apply outside CODEBASE_ENVIRONMENT=development');
  }

  const rootReal = await fs.realpath(options.root);
  if (path.basename(rootReal) !== 'generated-projects') {
    throw new Error('Resolved root is not a generated-projects directory');
  }

  const cutoff = now - options.olderThanHours * 60 * 60 * 1000;
  const candidates = [];
  for (const namespace of options.namespaces) {
    const namespacePath = path.join(rootReal, namespace);
    let namespaceStat;
    try {
      namespaceStat = await fs.lstat(namespacePath);
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    if (!namespaceStat.isDirectory() || namespaceStat.isSymbolicLink()) {
      throw new Error(`Namespace must be a real directory: ${namespace}`);
    }

    const entries = await fs.readdir(namespacePath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const projectPath = path.join(namespacePath, entry.name);
      const projectStat = await fs.lstat(projectPath);
      if (projectStat.mtimeMs >= cutoff) continue;
      candidates.push({
        namespace,
        name: entry.name,
        path: projectPath,
        ageHours: Math.floor((now - projectStat.mtimeMs) / 3_600_000),
      });
    }
  }

  if (options.apply) {
    for (const candidate of candidates) {
      await fs.rm(candidate.path, { recursive: true, force: true });
    }
  }

  return {
    mode: options.apply ? 'apply' : 'dry-run',
    root: rootReal,
    namespaces: options.namespaces,
    olderThanHours: options.olderThanHours,
    candidateCount: candidates.length,
    candidates: candidates.map(({ namespace, name, ageHours }) => ({
      namespace,
      name,
      ageHours,
    })),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return;
  }
  const result = await pruneDevGeneratedProjects(args);
  console.log(JSON.stringify(result, null, 2));
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    console.error(`prune-dev-generated-projects: ${error.message}`);
    process.exitCode = 1;
  });
}
