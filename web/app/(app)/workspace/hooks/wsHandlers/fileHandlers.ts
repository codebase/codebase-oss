import { authedBackendFetch } from '@/lib/backendAuth';
import type { FileInfo } from '../../types';
import type { WsHandlerContext, WsPayload } from './types';
import { persistWorkspaceSession } from '../workspaceSessionCache';

export function handleProjectCreated(data: WsPayload, ctx: WsHandlerContext): void {
  // Backend sends { type, projectId, projectName, displayName, projectPath }
  const createdProjectId = data.projectId || data.project?.id;
  if (createdProjectId) {
    ctx.setProjectId(createdProjectId);
    localStorage.setItem('codebase_projectId', createdProjectId);
    // Prefer the human project name over the storage-oriented display name,
    // whose default includes the short ID.
    const displayName = data.projectName || data.displayName || '';
    if (displayName) {
      ctx.setAppName(displayName);
    }
    const projectUuid = data.projectUuid || data.project?.uuid;
    if (projectUuid) {
      // Route replacement may remount before the new project's HTTP lookup works.
      persistWorkspaceSession(String(projectUuid), ctx.sessionIdRef.current);
      ctx.navigateToWorkspace(String(projectUuid));
    }
  } else {
    console.warn('project-created message received but no projectId found');
  }
}

export function handleFileCreated(data: WsPayload, ctx: WsHandlerContext): void {
  // Backend sends {type, fileName, projectId} (flat format)
  const fileName = data.fileName || data.file?.name;
  if (fileName) {
    ctx.addLog('file', fileName);

    // Build a FileInfo object from what we have
    const fileInfo: FileInfo = {
      name: fileName.split('/').pop() || fileName,
      path: fileName,
      type: 'file' as const,
      fullPath: data.fullPath || data.file?.fullPath,
      size: data.size || data.file?.size,
      content: data.content || data.file?.content,
    };

    // Set projectId if provided and not yet set
    if (data.projectId) {
      ctx.setProjectId((prev: string | null) => prev || data.projectId);
    }

    // Preview resolution on index.html creation is handled by the Convex
    // previewState subscription in usePreview — no WS-driven resolve here.

    // If plan.md, also populate the Plan tab
    if (fileInfo.name === 'plan.md') {
      if (fileInfo.content) {
        ctx.setPlanMarkdown(fileInfo.content);
      } else {
        // Content wasn't included in the event — fetch from backend
        const projId = data.projectId;
        if (projId) {
          import('../../utils').then(({ getBackendHttpBase }) => {
            const base = getBackendHttpBase();
            authedBackendFetch(`${base}/project/${encodeURIComponent(projId)}/read-file?path=${encodeURIComponent(fileInfo.path)}`)
              .then(r => r.ok ? r.text() : null)
              .then(content => { if (content) ctx.setPlanMarkdown(content); })
              .catch(() => { /* best effort */ });
          });
        }
      }
    }

    ctx.setFiles((prev) => {
      const existingIndex = prev.findIndex(f => f.path === fileInfo.path);
      if (existingIndex >= 0) {
        const updated = [...prev];
        updated[existingIndex] = fileInfo;
        return updated;
      }
      return [...prev, fileInfo];
    });

    // A file event means only that one write landed, not that the project is
    // runnable. Refreshing a static iframe here exposes half-written module
    // graphs and turns the starter preview into a stream of runtime errors.
    // Completion owns the next refresh after the browser QA gate accepts the
    // whole tree.
  }
}

export function handleSpecCreated(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setMessages((prev) => [...prev, {
    id: `spec-${Date.now()}`,
    role: 'assistant',
    content: JSON.stringify({ type: 'spec', data: data.spec }),
    timestamp: new Date().toISOString(),
  }]);
}

export function handleChunk(data: WsPayload, ctx: WsHandlerContext): void {
  // Chunks are Codex SDK streaming output -- don't dump into chat.
  // Route to logs pane as live output.
  if (data.text) {
    ctx.currentResponse.current += data.text;
    ctx.setCurrentOutput(ctx.currentResponse.current);
  }
}
