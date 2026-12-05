import { describe, expect, it } from 'vitest';
import type { ToolExecution } from '../types';
import { fileActivityFromTools, relativeActivityPath, FILE_MAP_LIMIT } from './fileActivityGraph';

const tool = (path: string, name = 'read_file', status: ToolExecution['status'] = 'completed'): ToolExecution => ({ id: path + name, name, status, args: { path }, timestamp: '' });

describe('live file activity projection', () => {
  it('uses only actual file tools, not inferred dependencies or command contents', () => {
    const activity = fileActivityFromTools([tool('src/App.tsx'), tool('secret-content', 'execute'), { ...tool('ignored'), args: { content: 'private source' } }]);
    expect(activity.total).toBe(1);
    expect(activity.files[0]).toMatchObject({ path: 'src/App.tsx', name: 'App.tsx', directory: 'src', action: 'read', touches: 1 });
    expect(JSON.stringify(activity)).not.toContain('private source');
  });
  it('deduplicates paths, keeps latest observed action/status, and supports native file_path', () => {
    const activity = fileActivityFromTools([tool('./src/App.tsx'), tool('src/App.tsx', 'edit_file', 'executing'), { ...tool('x'), args: { file_path: 'src/index.css' } }]);
    expect(activity.total).toBe(2);
    expect(activity.files[0]).toMatchObject({ path: 'src/App.tsx', action: 'write', status: 'executing', touches: 2 });
    expect(activity.files[1]?.path).toBe('src/index.css');
  });
  it.each(['/etc/passwd', '../secret', 'src/../secret', 'https://private/key', 'C:\\secret', 'x\0y', 'src//x', 'src/./x', '', 'x'.repeat(513)])('rejects non-project path %j', path => {
    expect(relativeActivityPath(path)).toBeNull();
    expect(fileActivityFromTools([tool(path)]).total).toBe(0);
  });
  it('preserves error/deletion states without making them a build verdict', () => {
    expect(fileActivityFromTools([tool('old.ts', 'delete_file', 'error')]).files[0]).toMatchObject({ action: 'delete', status: 'error' });
  });
  it('bounds visible nodes while retaining an honest total', () => {
    const activity = fileActivityFromTools(Array.from({ length: 70 }, (_, i) => tool(`src/file-${i}.tsx`)));
    expect(activity.total).toBe(70);
    expect(activity.files).toHaveLength(FILE_MAP_LIMIT);
    expect(activity.files.at(-1)?.path).toBe('src/file-69.tsx');
    expect(fileActivityFromTools([])).toEqual({ files: [], total: 0 });
  });
});
