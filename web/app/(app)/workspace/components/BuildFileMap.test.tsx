// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolExecution } from '../types';
import type { ActivityLink, ActivityNode } from './fileActivityLayout';
import { workspaceColors } from './AdvancedDrawer';
import BuildFileMap from './BuildFileMap';

const capture = vi.hoisted(() => ({
  reduced: false,
  props: {} as { graphData: { nodes: ActivityNode[]; links: ActivityLink[] }; linkDirectionalParticleWidth: (link: ActivityLink) => number; linkDirectionalParticles: (link: ActivityLink) => number; onRenderFramePost: (context: CanvasRenderingContext2D) => void },
  emit: vi.fn(),
}));
vi.mock('@mantine/hooks', async importOriginal => ({ ...await importOriginal<object>(), useReducedMotion: () => capture.reduced }));
vi.mock('react-force-graph-2d', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return { default: forwardRef((props, ref) => {
    capture.props = props as typeof capture.props;
    useImperativeHandle(ref, () => ({ zoom: vi.fn(() => 1), centerAt: vi.fn(), emitParticle: capture.emit }));
    return <canvas />;
  }) };
});

let frames: FrameRequestCallback[];
beforeEach(() => {
  frames = [];
  capture.reduced = false;
  capture.emit.mockClear();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() { this.callback([{ contentRect: { width: 900, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver); }
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const tool = (path: string, status: ToolExecution['status'] = 'completed'): ToolExecution => ({ id: path, name: 'read_file', args: { path }, status, timestamp: '' });
const view = (executions: ToolExecution[], onOpenFile = vi.fn()) => <MantineProvider><BuildFileMap executions={executions} active colors={workspaceColors(true)} isDark onOpenFile={onOpenFile} /></MantineProvider>;
const flushFrames = () => act(() => { const pending = frames.splice(0); pending.forEach(frame => frame(performance.now())); });

describe('file map event animation boundaries', () => {
  it('does not replay a restored snapshot, but emits a trail for a new observed event', () => {
    const snapshot = [tool('src/App.tsx')];
    const { rerender } = render(view(snapshot));
    flushFrames();
    expect(capture.emit).not.toHaveBeenCalled();
    const updated = [...snapshot, tool('src/components/Card.tsx')];
    rerender(view(updated));
    flushFrames();
    expect(capture.emit).toHaveBeenCalled();
    const count = capture.emit.mock.calls.length;
    rerender(view([...updated]));
    flushFrames();
    expect(capture.emit).toHaveBeenCalledTimes(count);
  });
  it('suppresses all particles and event trails with reduced motion', () => {
    capture.reduced = true;
    const { rerender } = render(view([tool('src/App.tsx', 'executing')]));
    rerender(view([tool('src/App.tsx', 'executing'), tool('src/main.tsx')]));
    flushFrames();
    expect(capture.props.graphData.links.every(link => capture.props.linkDirectionalParticleWidth(link) === 0)).toBe(true);
    expect(capture.props.graphData.links.every(link => capture.props.linkDirectionalParticles(link) === 0)).toBe(true);
    expect(capture.emit).not.toHaveBeenCalled();
  });
  it('sustains trails for recent completed work without replaying old activity', () => {
    let at = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => at);
    const { rerender } = render(view([tool('src/App.tsx')]));
    expect(capture.props.graphData.links.every(link => capture.props.linkDirectionalParticles(link) === 0)).toBe(true);
    rerender(view([tool('src/App.tsx'), tool('src/main.tsx')]));
    flushFrames();
    const recent = capture.props.graphData.links.find(link => link.paths.includes('src/main.tsx'))!;
    at = 5000;
    expect(capture.props.linkDirectionalParticles(recent)).toBe(2);
    expect(capture.props.linkDirectionalParticleWidth(recent)).toBe(1.5);
    at = 8000;
    expect(capture.props.linkDirectionalParticles(recent)).toBe(0);
    expect(capture.props.linkDirectionalParticleWidth(recent)).toBe(0);
  });
  it('pauses motion while keeping file selection and editor handoff available', () => {
    const open = vi.fn();
    render(view([tool('src/App.tsx', 'executing')], open));
    fireEvent.click(screen.getByRole('button', { name: 'Pause animation' }));
    expect(capture.props.graphData.links.every(link => capture.props.linkDirectionalParticleWidth(link) === 0)).toBe(true);
    expect(capture.props.graphData.links.every(link => capture.props.linkDirectionalParticles(link) === 0)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'src/App.tsx: Read' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open src/App.tsx' }));
    expect(open).toHaveBeenCalledWith('src/App.tsx');
    fireEvent.click(screen.getByRole('button', { name: 'Resume animation' }));
    expect(capture.props.graphData.links.some(link => capture.props.linkDirectionalParticleWidth(link) === 3)).toBe(true);
  });
  it('moves the agent marker toward the newly active file rather than teleporting', () => {
    let at = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => at);
    const rectangle = vi.fn();
    const context = Object.fromEntries(['save', 'restore', 'beginPath', 'moveTo', 'quadraticCurveTo', 'stroke', 'fill', 'arc', 'fillText'].map(key => [key, vi.fn()]));
    context.roundRect = rectangle;
    const paint = () => { capture.props.onRenderFramePost(context as unknown as CanvasRenderingContext2D); return rectangle.mock.calls.at(-1)![0] as number; };
    const { rerender } = render(view([tool('package.json', 'executing'), tool('src/App.tsx')]));
    const start = paint();
    at = 200;
    rerender(view([tool('package.json'), tool('src/App.tsx', 'executing')]));
    expect(paint()).toBe(start);
    at = 600;
    const middle = paint();
    at = 1000;
    const end = paint();
    expect(middle).toBeGreaterThan(start);
    expect(middle).toBeLessThan(end);
    const target = capture.props.graphData.nodes.find(node => node.file?.path === 'src/App.tsx')!;
    expect(end).toBe(target.x - target.side * 43 - 15);
  });
});
