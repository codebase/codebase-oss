/**
 * Per-app data backend (TrailBase) tools: provision, create tables, seed and
 * query, behind a latch that turns platform failures into one directive.
 */

import {
  provisionBackend,
  createTable as createTrailBaseTable,
  seedRows as seedTrailBaseRows,
  queryRows as queryTrailBaseRows,
} from '../../lib/trailbaseOrchestrator.js';
import { isBackendPlatformFailure, markBackendUnavailable } from '../../lib/backendCapability.js';
import { MAX_OUTPUT_CHARS, truncateOutput } from './shared.js';

// ── Per-app data backend (TrailBase) availability ───────────────────────
// The per-app backend depends on a control plane and an admin route this
// process does not own. When the PLATFORM fails (404/5xx, connection refused,
// timeout, provisioning) every backend_* call fails the same way, and letting
// the model retry used to end the build in a tool-error spiral. On the first
// platform failure we latch the backend off for the session and the process,
// the agent loop stops offering backend_* tools, and the model gets a plain
// directive to persist data in the browser. The directive is deliberately not
// an "Error:" result: the platform broke, not the model, so it must not count
// toward the governor's error spiral. Model-argument errors still do.
export function backendUnavailableDirective() {
  return [
    'BACKEND UNAVAILABLE: the app backend is unavailable in this environment.',
    'The backend_* tools have been removed. Do not try to create tables or call a data API.',
    'Persist data in the browser instead: use localStorage for everything the app saves (favorites, lists, settings), with in-memory React state for the session.',
    'Build the complete app this way, and say plainly in the UI copy or your summary that saved data stays in this browser.',
  ].join('\n');
}

export function createBackendTools(ctx) {
  const { root, projectId, session, log } = ctx;

  // Harness entrypoints run without a session; keep the latch local too so a
  // dead backend is still only hit once per handler set.
  let backendDown = false;
  const backendLatched = () => backendDown || session?.backendUnavailable === true;
  const latchBackendUnavailable = (err) => {
    backendDown = true;
    if (session) session.backendUnavailable = true;
    markBackendUnavailable(err?.message || String(err));
    return backendUnavailableDirective();
  };

  return {
    async backend_provision() {
      if (!projectId) {
        return 'Error: backend tools require a project context (no projectId bound).';
      }
      if (backendLatched()) return backendUnavailableDirective();

      try {
        const backend = await provisionBackend(projectId);
        if (session) session.backendUrl = backend.publicUrl;
        // Hand the model a *relative* base path. The platform proxies
        // /app-api/* → TrailBase in production (Nginx) and in preview
        // (the backend's appApiProxy route), so generated frontend code
        // works in dev, preview, AND deploy without env-specific URL
        // switching. Embedding the absolute publicUrl used to leak the
        // production domain into preview iframes and trigger CORS.
        const apiBase = `/app-api/${projectId}`;
        return [
          'Backend provisioned. Use this RELATIVE base path in generated frontend code:',
          `  ${apiBase}`,
          '',
          `Records API base: ${apiBase}/api/records/v1/{table}`,
          `Health check:     ${apiBase}/api/healthcheck`,
          '',
          'Important: do NOT prefix with https://codebase.design or any other host.',
          `Use the path above as-is — fetch('${apiBase}/api/records/v1/todos').`,
          '',
          'Do NOT pass this base to a TrailBase SDK client (initClient). The SDK',
          'builds record requests from absolute paths (/api/records/v1/...), which',
          `drop the ${apiBase} prefix and hit the wrong host. Use raw fetch() with`,
          'the full path above.',
          '',
          'Next: call backend_create_table to declare each table the app needs.',
        ].join('\n');
      } catch (err) {
        log.warn('backend_provision failed', { projectId, error: err.message });
        if (isBackendPlatformFailure(err)) return latchBackendUnavailable(err);
        return `Error provisioning backend: ${err.message}`;
      }
    },

    async backend_create_table({ name, columns, read = 'public', write = 'public' }) {
      if (!projectId) {
        return 'Error: backend tools require a project context (no projectId bound).';
      }
      if (!name) return 'Error: "name" is required.';
      if (!Array.isArray(columns) || columns.length === 0) {
        return 'Error: "columns" must be a non-empty array of {name, type, required?}.';
      }
      if (read !== 'public' && read !== 'auth') return 'Error: "read" must be "public" or "auth".';
      if (write !== 'public' && write !== 'auth') return 'Error: "write" must be "public" or "auth".';
      if (backendLatched()) return backendUnavailableDirective();

      try {
        const backend = await provisionBackend(projectId);
        if (session) session.backendUrl = backend.publicUrl;
        const result = await createTrailBaseTable({
          appId: projectId,
          name,
          columns,
          read,
          write,
        });
        const colList = result.columns.map((column) => `${column.name} ${column.type}`).join(', ');
        // Relative path — same rationale as in backend_provision: the
        // platform proxies /app-api/* in every environment, so the model
        // should never embed a hostname. Embedded hostnames break preview
        // (CORS) and tie the build to one deployment.
        const apiBase = `/app-api/${projectId}`;
        const exampleFetch = [
          '// From the generated frontend:',
          `await fetch('${apiBase}${result.recordApiBase}', {`,
          `  method: 'POST',`,
          `  headers: { 'Content-Type': 'application/json' },`,
          `  body: JSON.stringify({ /* your data columns here */ }),`,
          `});`,
        ].join('\n');
        return [
          `Created table "${result.table}" with ${result.columns.length} columns: ${colList}`,
          `REST endpoint: ${apiBase}${result.recordApiBase}`,
          `Access: read=${read}, write=${write}`,
          '',
          exampleFetch,
        ].join('\n');
      } catch (err) {
        log.warn('backend_create_table failed', { projectId, name, error: err.message });
        if (isBackendPlatformFailure(err)) return latchBackendUnavailable(err);
        return `Error creating table "${name}": ${err.message}`;
      }
    },

    async backend_seed({ table, rows }) {
      if (!projectId) {
        return 'Error: backend tools require a project context (no projectId bound).';
      }
      if (!table) return 'Error: "table" is required.';
      if (!Array.isArray(rows) || rows.length === 0) {
        return 'Error: "rows" must be a non-empty array.';
      }
      if (backendLatched()) return backendUnavailableDirective();

      try {
        const result = await seedTrailBaseRows({ appId: projectId, table, rows });
        const errLines = (result.errors || []).slice(0, 5).map((row) => `  row ${row.index}: ${row.error}`);
        const errSummary = result.errors?.length
          ? `\nFailed rows: ${result.errors.length}\n${errLines.join('\n')}${result.errors.length > 5 ? '\n  ...' : ''}`
          : '';
        return `Seeded ${result.inserted}/${rows.length} row(s) into "${table}".${errSummary}`;
      } catch (err) {
        log.warn('backend_seed failed', { projectId, table, error: err.message });
        if (isBackendPlatformFailure(err)) return latchBackendUnavailable(err);
        return `Error seeding "${table}": ${err.message}`;
      }
    },

    async backend_query({ table, filter, limit, order }) {
      if (!projectId) {
        return 'Error: backend tools require a project context (no projectId bound).';
      }
      if (!table) return 'Error: "table" is required.';
      if (backendLatched()) return backendUnavailableDirective();

      try {
        const result = await queryTrailBaseRows({ appId: projectId, table, filter, limit, order });
        if (result.count === 0) return `No rows in "${table}" matching the query.`;
        const preview = JSON.stringify(result.rows, null, 2);
        return await truncateOutput(
          `Got ${result.count} row(s) from "${table}":\n\n${preview}`,
          MAX_OUTPUT_CHARS,
          root,
        );
      } catch (err) {
        log.warn('backend_query failed', { projectId, table, error: err.message });
        if (isBackendPlatformFailure(err)) return latchBackendUnavailable(err);
        return `Error querying "${table}": ${err.message}`;
      }
    },
  };
}
