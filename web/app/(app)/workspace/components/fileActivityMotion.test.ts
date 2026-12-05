import { describe, expect, it } from 'vitest';
import { fileActivityFromTools } from './fileActivityGraph';
import { layoutFileActivity } from './fileActivityLayout';
import { ARRIVAL_MS, easedPoint, recentActivityIntensity, stepActivityNodes, transitionActivityNodes, type NodeTransition } from './fileActivityMotion';

const layout = (paths: string[]) => layoutFileActivity(fileActivityFromTools(paths.map(path => ({ id: path, name: 'read_file', args: { path }, status: 'completed', timestamp: '' }))).files);
const parents = (graph: ReturnType<typeof layout>) => new Map(graph.links.map(link => [String(link.target), String(link.source)]));

describe('file map motion', () => {
  it('holds recent activity for two seconds, then fades it over six seconds', () => {
    expect(recentActivityIntensity(0)).toBe(1);
    expect(recentActivityIntensity(2000)).toBe(1);
    expect(recentActivityIntensity(5000)).toBe(0.5);
    expect(recentActivityIntensity(7500)).toBeGreaterThan(0);
    expect(recentActivityIntensity(8000)).toBe(0);
    expect(recentActivityIntensity(Infinity)).toBe(0);
  });
  it('clamps eased travel and settles exactly on the target', () => {
    expect(easedPoint({ x: 0, y: 0 }, { x: 100, y: 50 }, -1)).toEqual({ x: 0, y: 0, progress: 0 });
    expect(easedPoint({ x: 0, y: 0 }, { x: 100, y: 50 }, ARRIVAL_MS)).toEqual({ x: 100, y: 50, progress: 1 });
    expect(easedPoint({ x: 0, y: 0 }, { x: 100, y: 50 }, ARRIVAL_MS / 2).x).toBeGreaterThan(50);
  });
  it('loads a historical snapshot settled without arrivals', () => {
    const graph = layout(['src/App.tsx']);
    const transitions = new Map<string, NodeTransition>();
    const nodes = transitionActivityNodes(graph.nodes, parents(graph), new Map(), transitions, 100, false);
    expect(transitions.size).toBe(0);
    expect(nodes.every(node => node.opacity === 1)).toBe(true);
  });
  it('grows a newly observed file from its parent and reaches its real layout position', () => {
    const initial = layout([]);
    const previous = new Map(initial.nodes.map(node => [node.id, node]));
    const graph = layout(['src/App.tsx']);
    const transitions = new Map<string, NodeTransition>();
    const nodes = transitionActivityNodes(graph.nodes, parents(graph), previous, transitions, 100, true);
    const file = nodes.find(node => node.file)!;
    expect(file.opacity).toBe(0);
    expect(file.x).not.toBe(graph.nodes.find(node => node.file)!.x);
    stepActivityNodes(nodes, transitions, 100 + ARRIVAL_MS / 2, false);
    expect(file.opacity).toBeGreaterThan(0);
    expect(file.opacity).toBeLessThan(1);
    stepActivityNodes(nodes, transitions, 100 + ARRIVAL_MS, false);
    expect(file.x).toBe(graph.nodes.find(node => node.file)!.x);
    expect(file.opacity).toBe(1);
    expect(transitions.size).toBe(0);
  });
  it('retargets from the rendered position, not an obsolete starting point', () => {
    const first = layout(['src/App.tsx']);
    const transitions = new Map<string, NodeTransition>();
    const nodes = transitionActivityNodes(first.nodes, parents(first), new Map(layout([]).nodes.map(node => [node.id, node])), transitions, 0, true);
    stepActivityNodes(nodes, transitions, 200, false);
    const before = { x: nodes.find(node => node.file)!.x, y: nodes.find(node => node.file)!.y };
    const next = layout(['src/App.tsx', 'src/a.ts', 'src/b.ts']);
    transitionActivityNodes(next.nodes, parents(next), new Map(nodes.map(node => [node.id, node])), transitions, 200, true);
    expect(transitions.get('file:src/App.tsx')?.from).toEqual(before);
  });
  it('snaps to static positions when reduced motion is enabled and removes stale transitions', () => {
    const graph = layout(['src/App.tsx']);
    const transitions = new Map<string, NodeTransition>();
    const nodes = transitionActivityNodes(graph.nodes, parents(graph), new Map(layout([]).nodes.map(node => [node.id, node])), transitions, 0, true);
    stepActivityNodes(nodes, transitions, 0, true);
    expect(transitions.size).toBe(0);
    expect(nodes.find(node => node.file)?.opacity).toBe(1);
    transitions.set('gone', { from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, startedAt: 0, fromOpacity: 0 });
    transitionActivityNodes([], new Map(), new Map(), transitions, 0, true);
    expect(transitions.size).toBe(0);
  });
});
