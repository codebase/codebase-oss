/**
 * Architecture Graph Generator
 *
 * Scans a project directory's source files, extracts import relationships,
 * and produces a compact Mermaid graph that captures the component hierarchy.
 *
 * The graph is persisted to .codebase-metadata.json and injected into
 * AGENTS.md as a verifiable architecture contract. If the agent's
 * implementation diverges from the graph, the build has a structural error.
 *
 * Designed to be token-efficient: caps at 30 nodes, uses short IDs, and
 * collapses leaf nodes with no dependents.
 */
import { promises as fs } from 'fs';
import path from 'path';
import { readMetadata, writeMetadata } from '../lib/metadata.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('ArchitectureGraph');

/** File extensions to analyze for imports. */
const SOURCE_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.vue', '.svelte', '.css', '.scss',
]);

/** Directories to skip. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.phrase',
  '.conversation-history', '__pycache__',
]);

/** Files to skip. */
const SKIP_FILES = new Set([
  'AGENTS.md', 'CONTEXT.md', 'RULES.md', 'plan.md',
  'StyleGuide.md', '.codebase-metadata.json',
]);

/** Max nodes in the graph to keep token budget reasonable. */
const MAX_NODES = 30;

/**
 * Recursively collect source files from a project directory.
 * @param {string} dir - Directory to scan
 * @param {string} base - Project root (for relative paths)
 * @returns {Promise<string[]>} Relative file paths
 */
async function collectSourceFiles(dir, base) {
  const results = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.') continue;
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      results.push(...await collectSourceFiles(fullPath, base));
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (SOURCE_EXTENSIONS.has(ext)) {
        results.push(path.relative(base, fullPath));
      }
    }
  }
  return results;
}

/**
 * Extract local import targets from a source file.
 * Only captures relative imports (./foo, ../bar) — not npm packages.
 * @param {string} content - File content
 * @returns {string[]} Raw import specifiers
 */
function extractLocalImports(content) {
  const imports = [];
  // ES6: import ... from './foo'  or  import './foo'
  //       export { X } from './foo'  (re-exports / barrel files)
  const esRegex = /(?:import\s+.*?\s+from\s+|import\s+|export\s+.*?\s+from\s+)['"](\.[^'"]+)['"]/g;
  // CJS: require('./foo')
  const cjsRegex = /require\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  // CSS: @import './foo.css'  or  @import url('./foo.css')
  const cssRegex = /@import\s+(?:url\(\s*)?['"](\.[^'"]+)['"]\s*\)?/g;

  let match;
  while ((match = esRegex.exec(content)) !== null) imports.push(match[1]);
  while ((match = cjsRegex.exec(content)) !== null) imports.push(match[1]);
  while ((match = cssRegex.exec(content)) !== null) imports.push(match[1]);
  return imports;
}

/**
 * Resolve an import specifier to a relative file path.
 * Handles extensionless imports by checking known extensions.
 * @param {string} specifier - e.g. './components/Header'
 * @param {string} fromFile - Importing file's relative path
 * @param {Set<string>} knownFiles - Set of all source file paths
 * @returns {string|null} Resolved relative path or null
 */
function resolveImport(specifier, fromFile, knownFiles) {
  const fromDir = path.dirname(fromFile);
  const raw = path.normalize(path.join(fromDir, specifier));

  // Direct match
  if (knownFiles.has(raw)) return raw;

  // Try with extensions
  for (const ext of SOURCE_EXTENSIONS) {
    const withExt = raw + ext;
    if (knownFiles.has(withExt)) return withExt;
  }

  // Try index files
  for (const ext of SOURCE_EXTENSIONS) {
    const indexPath = path.join(raw, 'index' + ext);
    if (knownFiles.has(indexPath)) return indexPath;
  }

  return null;
}

/**
 * Generate a short, readable node ID from a file path.
 * e.g. 'src/components/Header.tsx' → 'Header'
 */
function nodeId(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  // Avoid collisions with common names
  if (base === 'index') {
    const parent = path.basename(path.dirname(filePath));
    return parent || 'index';
  }
  return base;
}

/**
 * Build a Mermaid graph string from a dependency map.
 * @param {Map<string, Set<string>>} deps - filePath → Set of imported filePaths
 * @param {Map<string, string>} fileToNode - filePath → display node ID
 * @returns {string} Mermaid graph definition (without fences)
 */
function buildMermaidGraph(deps, fileToNode) {
  const lines = ['graph TD'];
  const edges = new Set();

  for (const [file, imports] of deps) {
    const fromNode = fileToNode.get(file);
    if (!fromNode) continue;

    for (const imp of imports) {
      const toNode = fileToNode.get(imp);
      if (!toNode || fromNode === toNode) continue;
      const edge = `    ${fromNode} --> ${toNode}`;
      if (!edges.has(edge)) {
        edges.add(edge);
        lines.push(edge);
      }
    }
  }

  // Only return if there are actual edges
  return edges.size > 0 ? lines.join('\n') : '';
}

/**
 * Generate a Mermaid architecture graph for a project.
 * @param {string} projectDir - Absolute path to the project
 * @returns {Promise<string>} Mermaid graph string (empty if project is too small)
 */
export async function generateArchitectureGraph(projectDir) {
  const sourceFiles = await collectSourceFiles(projectDir, projectDir);
  if (sourceFiles.length < 3) return ''; // Too small for a meaningful graph

  const knownFiles = new Set(sourceFiles);
  const deps = new Map();

  // Build dependency map
  for (const file of sourceFiles) {
    const fullPath = path.join(projectDir, file);
    let content;
    try {
      content = await fs.readFile(fullPath, 'utf-8');
    } catch {
      continue;
    }

    const localImports = extractLocalImports(content);
    const resolved = new Set();
    for (const spec of localImports) {
      const target = resolveImport(spec, file, knownFiles);
      if (target) resolved.add(target);
    }
    if (resolved.size > 0) deps.set(file, resolved);
  }

  // Assign node IDs with two-pass collision resolution.
  // Uses __ separator so mermaid doesn't misparse the node name.
  const fileToNode = new Map();
  const idToFiles = new Map();
  for (const file of sourceFiles) {
    const id = nodeId(file);
    if (!idToFiles.has(id)) idToFiles.set(id, []);
    idToFiles.get(id).push(file);
  }
  for (const [id, files] of idToFiles) {
    if (files.length === 1) {
      fileToNode.set(files[0], id);
    } else {
      for (const file of files) {
        const parent = path.basename(path.dirname(file));
        const disambiguated = parent ? `${parent}__${id}` : `${id}_${files.indexOf(file)}`;
        fileToNode.set(file, disambiguated);
      }
    }
  }

  // Cap at MAX_NODES — keep files with the most connections
  if (fileToNode.size > MAX_NODES) {
    // Score each file by (imports + importedBy)
    const scores = new Map();
    for (const file of sourceFiles) scores.set(file, 0);
    for (const [file, imports] of deps) {
      scores.set(file, (scores.get(file) || 0) + imports.size);
      for (const imp of imports) {
        scores.set(imp, (scores.get(imp) || 0) + 1);
      }
    }
    const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
    const keep = new Set(sorted.slice(0, MAX_NODES).map(([f]) => f));

    // Prune
    for (const file of sourceFiles) {
      if (!keep.has(file)) {
        fileToNode.delete(file);
        deps.delete(file);
      }
    }
    // Clean up edges pointing to pruned nodes
    for (const [, imports] of deps) {
      for (const imp of imports) {
        if (!keep.has(imp)) imports.delete(imp);
      }
    }
  }

  return buildMermaidGraph(deps, fileToNode);
}

/**
 * Generate the architecture graph, validate against the prior contract,
 * persist the updated graph to metadata, and return any divergences.
 *
 * Called after successful builds so AGENTS.md picks it up next time.
 *
 * @param {string} projectDir
 * @returns {Promise<{divergences: Array}|null>} Divergences or null on skip/error
 */
export async function persistArchitectureGraph(projectDir) {
  try {
    const graph = await generateArchitectureGraph(projectDir);
    if (!graph) return null;

    const metadata = (await readMetadata(projectDir)) || {};
    const previousGraph = metadata.architectureGraph || '';

    // Validate: diff current edges against the previous contract
    const divergences = validateArchitecture(previousGraph, graph);

    metadata.architectureGraph = graph;
    if (divergences.length > 0) {
      // Persist divergences so AGENTS.md can surface them on the next turn
      metadata.architectureDivergences = divergences.slice(0, 10); // cap
    } else {
      delete metadata.architectureDivergences;
    }

    await writeMetadata(projectDir, metadata);
    log.info('Architecture graph persisted', {
      projectDir,
      edges: (graph.match(/-->/g) || []).length,
      divergences: divergences.length,
    });

    return { divergences };
  } catch (err) {
    // Best-effort — never block a build
    log.debug('Failed to generate architecture graph', { error: err.message });
    return null;
  }
}

/**
 * Parse mermaid graph edges into a Set of "A --> B" strings.
 * @param {string} mermaid
 * @returns {Set<string>}
 */
function parseEdges(mermaid) {
  const edges = new Set();
  if (!mermaid) return edges;
  const regex = /^\s*(\S+)\s+-->\s+(\S+)/gm;
  let m;
  while ((m = regex.exec(mermaid)) !== null) {
    edges.add(`${m[1]} --> ${m[2]}`);
  }
  return edges;
}

/**
 * Compare two mermaid graphs and return structural divergences.
 *
 * @param {string} previous - Prior architecture contract
 * @param {string} current - Newly generated graph
 * @returns {Array<{type: 'added'|'removed', edge: string}>}
 */
export function validateArchitecture(previous, current) {
  const prevEdges = parseEdges(previous);
  const currEdges = parseEdges(current);
  const divergences = [];

  for (const edge of currEdges) {
    if (!prevEdges.has(edge)) {
      divergences.push({ type: 'added', edge });
    }
  }
  for (const edge of prevEdges) {
    if (!currEdges.has(edge)) {
      divergences.push({ type: 'removed', edge });
    }
  }

  return divergences;
}
