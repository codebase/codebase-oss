import { describe, expect, it } from 'vitest';
import { fileActivityFromTools } from './fileActivityGraph';
import { layoutFileActivity } from './fileActivityLayout';

function layout(paths: string[]) {
  return layoutFileActivity(fileActivityFromTools(paths.map(path => ({ id: path, name: 'read_file', args: { path }, status: 'completed', timestamp: '' }))).files);
}

describe('file activity folder layout', () => {
  it('keeps the agent alone when no files have been observed', () => {
    expect(layout([]).nodes.map(node => node.id)).toEqual(['agent']);
    expect(layout([]).links).toEqual([]);
  });
  it('connects each observed file through its real directory ancestors', () => {
    const graph = layout(['package.json', 'src/App.tsx', 'src/components/Card.tsx']);
    const nodes = new Map(graph.nodes.map(node => [node.id, node]));
    for (const link of graph.links) {
      expect(nodes.has(String(link.source))).toBe(true);
      expect(nodes.has(String(link.target))).toBe(true);
      expect(link.paths.length).toBeGreaterThan(0);
    }
    const cardEdge = graph.links.find(link => link.target === 'file:src/components/Card.tsx')!;
    expect(nodes.get(String(cardEdge.source))?.label).toBe('components');
    const srcEdge = graph.links.find(link => link.target === cardEdge.source)!;
    expect(nodes.get(String(srcEdge.source))?.label).toBe('src');
    expect(graph.links.some(link => String(link.source).startsWith('file:'))).toBe(false);
  });
  it('has deterministic, non-overlapping file positions independent of event order', () => {
    const paths = ['src/a.ts', 'src/b.ts', 'lib/c.ts', 'lib/d.ts', 'package.json'];
    const positions = (input: string[]) => layout(input).nodes.filter(node => node.file).map(({ id, x, y }) => ({ id, x, y })).sort((a, b) => a.id.localeCompare(b.id));
    expect(positions(paths)).toEqual(positions([...paths].reverse()));
    expect(new Set(positions(paths).map(({ x, y }) => `${x}:${y}`)).size).toBe(paths.length);
  });
  it('bounds directory nodes and horizontal depth for deeply nested paths', () => {
    const graph = layout(['a/b/c/d/e/f/g/h/deep.ts']);
    expect(graph.nodes.filter(node => node.kind === 'folder')).toHaveLength(4);
    expect(graph.nodes.some(node => node.id.endsWith('a/b/c/d/e/f/g/h'))).toBe(true);
    expect(graph.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y) && Math.abs(node.x) <= 372)).toBe(true);
  });
  it('splits a large single directory across both sides instead of one tall column', () => {
    const graph = layout(Array.from({ length: 32 }, (_, index) => `src/file-${index}.ts`));
    expect(graph.nodes.filter(node => node.file && node.side < 0)).toHaveLength(16);
    expect(graph.nodes.filter(node => node.file && node.side > 0)).toHaveLength(16);
  });
});
