import type { FileActivity } from './fileActivityGraph';

export interface ActivityNode {
  id: string;
  kind: 'agent' | 'folder' | 'file';
  label: string;
  side: number;
  x: number;
  y: number;
  fx: number;
  fy: number;
  paths: string[];
  file?: FileActivity;
  opacity?: number;
}
export interface ActivityLink {
  source: string | ActivityNode;
  target: string | ActivityNode;
  paths: string[];
}

/** Folder edges describe paths, never guessed imports or dependencies. */
export function layoutFileActivity(files: readonly FileActivity[]) {
  const nodes: ActivityNode[] = [{ id: 'agent', kind: 'agent', label: 'Codebase', side: 0, x: 0, y: 0, fx: 0, fy: 0, paths: files.map(file => file.path) }];
  const links: ActivityLink[] = [];
  const groups = new Map<string, FileActivity[]>();
  for (const file of files) groups.set(file.directory, [...(groups.get(file.directory) ?? []), file]);
  const sides: [FileActivity[], FileActivity[]] = [[], []];
  for (const [, group] of [...groups].sort(([a, aa], [b, bb]) => bb.length - aa.length || a.localeCompare(b))) {
    const sorted = [...group].sort((a, b) => a.path.localeCompare(b.path));
    const chunkSize = Math.max(1, Math.ceil(files.length / 2));
    for (let start = 0; start < sorted.length; start += chunkSize) {
      const side = sides[0].length <= sides[1].length ? 0 : 1;
      sides[side].push(...sorted.slice(start, start + chunkSize));
    }
  }
  for (const [sideIndex, sideFiles] of sides.entries()) {
    const side = sideIndex === 0 ? -1 : 1;
    const ordered = [...sideFiles].sort((a, b) => a.directory.localeCompare(b.directory) || a.name.localeCompare(b.name));
    const folders = new Map<string, { node: ActivityNode; ys: number[]; parent: string }>();
    const maxDepth = Math.max(1, ...ordered.map(file => file.directory === '/' ? 0 : file.directory.split('/').length));
    const leafX = side * (140 + Math.min(maxDepth, 4) * 58);
    for (const [index, file] of ordered.entries()) {
      const y = (index - (ordered.length - 1) / 2) * 62;
      const ancestors = file.directory === '/' ? [] : file.directory.split('/');
      const parts = ancestors.length > 4 ? [...ancestors.slice(0, 3), ancestors.slice(3).join('/')] : ancestors;
      let parent = 'agent';
      for (let depth = 0; depth < parts.length; depth++) {
        const path = parts.slice(0, depth + 1).join('/');
        const id = `folder:${side}:${path}`;
        let folder = folders.get(id);
        if (!folder) {
          const x = side * (52 + ((depth + 1) / (parts.length + 1)) * (Math.abs(leafX) - 75));
          folder = { node: { id, kind: 'folder', label: parts[depth]!, side, x, y: 0, fx: x, fy: 0, paths: [] }, ys: [], parent };
          folders.set(id, folder);
        }
        folder.ys.push(y);
        folder.node.paths.push(file.path);
        parent = id;
      }
      nodes.push({ id: file.id, kind: 'file', label: file.name, side, x: leafX, y, fx: leafX, fy: y, paths: [file.path], file });
      links.push({ source: parent, target: file.id, paths: [file.path] });
    }
    for (const { node, ys, parent } of folders.values()) {
      node.y = node.fy = ys.reduce((sum, y) => sum + y, 0) / ys.length;
      nodes.push(node);
      links.push({ source: parent, target: node.id, paths: node.paths });
    }
  }
  return { nodes, links };
}
