import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '@/convex/_generated/api';
import { auth } from '@/lib/auth';
import { isConvexAuthConfigured, mintConvexToken } from '@/lib/convexAuthToken';

type DataRecord = Record<string, unknown>;

interface TableResult {
  name: string;
  records: DataRecord[];
  columns: string[];
  cursor: string | null;
}

const COMMON_TABLES = [
  'users',
  'profiles',
  'videos',
  'comments',
  'categories',
  'posts',
  'messages',
  'likes',
  'favorites',
  'bookmarks',
  'tasks',
  'todos',
  'notes',
  'items',
  'orders',
  'products',
  'transactions',
  'revenue_submissions',
  'revenue_estimates',
  'settings',
];

const SOURCE_EXTENSIONS = new Set([
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.sql',
]);

const SKIP_DIRS = new Set([
  '.git',
  '.next',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
]);

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status });
}

function getConvexClient(authToken: string) {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL;
  if (!url) throw new Error('Convex URL is not configured');
  const client = new ConvexHttpClient(url);
  client.setAuth(authToken);
  return client;
}

function trailbaseBaseUrl(appId: string) {
  const configured = process.env.TRAILBASE_PUBLIC_BASE_URL
    || process.env.NEXT_PUBLIC_TRAILBASE_PUBLIC_BASE_URL
    || 'https://codebase.design/app-api';
  const base = configured.replace(/\/+$/, '');
  if ((process.env.TRAILBASE_MODE || '').toLowerCase() === 'single') return base;
  return `${base}/${encodeURIComponent(appId)}`;
}

function projectDirFrom(projectDir?: string | null) {
  if (!projectDir) return null;
  if (path.isAbsolute(projectDir)) return projectDir;
  return path.resolve(process.cwd(), 'backend', 'generated-projects', projectDir);
}

function addCandidate(candidates: Set<string>, raw: string | undefined) {
  if (!raw) return;
  const value = raw.trim();
  if (/^[A-Za-z_][A-Za-z0-9_]{1,63}$/.test(value)) candidates.add(value);
}

function discoverFromContent(candidates: Set<string>, content: string) {
  const recordPath = /\/api\/records\/v1\/([A-Za-z_][A-Za-z0-9_]{1,63})/g;
  const recordsCall = /\.records\s*\(\s*['"`]([A-Za-z_][A-Za-z0-9_]{1,63})['"`]/g;
  const collectionBlock = /\b(?:COLLECTIONS|TABLES|TABLE_NAMES|RECORD_TABLES)\b[\s\S]{0,2400}/g;
  const stringLiteral = /['"`]([A-Za-z_][A-Za-z0-9_]{1,63})['"`]/g;

  for (const match of content.matchAll(recordPath)) addCandidate(candidates, match[1]);
  for (const match of content.matchAll(recordsCall)) addCandidate(candidates, match[1]);
  for (const block of content.matchAll(collectionBlock)) {
    for (const match of block[0].matchAll(stringLiteral)) addCandidate(candidates, match[1]);
  }
}

async function scanProjectTables(projectDir: string | null) {
  const candidates = new Set<string>();
  let filesRead = 0;

  async function visit(dir: string, depth: number): Promise<void> {
    if (depth > 5 || filesRead > 180) return;
    let entries: Array<import('node:fs').Dirent>;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (filesRead > 180) break;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await visit(path.join(dir, entry.name), depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!SOURCE_EXTENSIONS.has(ext)) continue;
      const filePath = path.join(dir, entry.name);
      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        continue;
      }
      if (stat.size > 350_000) continue;
      try {
        discoverFromContent(candidates, await fs.readFile(filePath, 'utf8'));
        filesRead += 1;
      } catch {
        // Ignore unreadable generated artifacts.
      }
    }
  }

  if (projectDir) await visit(projectDir, 0);
  for (const table of COMMON_TABLES) candidates.add(table);
  return Array.from(candidates);
}

function collectColumns(records: DataRecord[]) {
  const columns = new Set<string>();
  for (const record of records.slice(0, 40)) {
    for (const key of Object.keys(record)) columns.add(key);
  }
  return Array.from(columns);
}

async function fetchTable(baseUrl: string, table: string): Promise<TableResult | null> {
  const response = await fetch(
    `${baseUrl}/api/records/v1/${encodeURIComponent(table)}?limit=200`,
    {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    },
  );

  if (!response.ok) return null;
  const data = await response.json() as { records?: DataRecord[]; cursor?: string };
  if (!Array.isArray(data.records)) return null;
  return {
    name: table,
    records: data.records,
    columns: collectColumns(data.records),
    cursor: data.cursor || null,
  };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = await auth();
  const viewerUserId = session?.user?.id || '';
  if (!viewerUserId) {
    return json(401, { error: 'viewer_user_required' });
  }
  if (!isConvexAuthConfigured()) {
    return json(500, { error: 'convex_auth_unconfigured' });
  }

  try {
    const { token } = mintConvexToken(viewerUserId);
    const client = getConvexClient(token);
    const project = await client.query(api.projects.getByUuid, {
      uuid: id,
    });

    if (!project) return json(404, { error: 'project_not_found' });
    if (!project.isOwner) return json(403, { error: 'owner_required' });

    const appId = project.projectId;
    const projectDir = projectDirFrom(project.projectDir);
    const candidates = await scanProjectTables(projectDir);
    const baseUrl = trailbaseBaseUrl(appId);
    const settled = await Promise.allSettled(
      candidates.map((table) => fetchTable(baseUrl, table)),
    );
    const tables = settled
      .map((result) => result.status === 'fulfilled' ? result.value : null)
      .filter((table): table is TableResult => Boolean(table))
      .filter((table) => table.records.length > 0 || candidates.includes(table.name));

    return json(200, {
      generatedAt: new Date().toISOString(),
      workspaceUuid: id,
      project: {
        id: project.projectId,
        uuid: project.uuid,
        name: project.name || project.slug || project.projectId,
        ownerUserId: project.userId,
      },
      backend: {
        appId,
        baseUrl,
      },
      discoveredTables: candidates,
      tables,
    });
  } catch (error) {
    return json(500, {
      error: 'trailbase_data_failed',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
