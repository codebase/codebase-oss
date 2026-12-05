import type { ToolExecution } from '../types';

export type FileAction = 'read' | 'write' | 'delete';
export interface FileActivity {
  id: string;
  path: string;
  name: string;
  directory: string;
  action: FileAction;
  status: ToolExecution['status'];
  touches: number;
}

const actions: Record<string, FileAction> = {
  read_file: 'read', write_file: 'write', edit_file: 'write', delete_file: 'delete',
};
export const FILE_MAP_LIMIT = 32;

export function relativeActivityPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > 512 || /[\x00-\x1f\x7f\\:]/.test(value)) return null;
  const path = value.replace(/^(\.\/)+/, '');
  if (path.startsWith('/') || path.split('/').some(part => !part || part === '..' || part === '.')) return null;
  return path;
}

/** Only observed file-tool arguments become nodes; never parse command text or source. */
export function fileActivityFromTools(executions: readonly ToolExecution[]) {
  const files = new Map<string, FileActivity>();
  for (const execution of executions) {
    const action = actions[execution.name];
    const path = relativeActivityPath(execution.args?.path ?? execution.args?.file_path);
    if (!action || !path) continue;
    const parts = path.split('/');
    const previous = files.get(path);
    files.delete(path);
    files.set(path, {
      id: `file:${path}`, path, name: parts.pop()!, directory: parts.join('/') || '/',
      action, status: execution.status, touches: (previous?.touches ?? 0) + 1,
    });
  }
  return { files: [...files.values()].slice(-FILE_MAP_LIMIT), total: files.size };
}
