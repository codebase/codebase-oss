'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ActionIcon, Tooltip } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import { IconFocusCentered, IconPlayerPause, IconPlayerPlay, IconFileCode, IconX } from '@tabler/icons-react';
import ForceGraph2D, { type ForceGraphMethods, type NodeObject } from 'react-force-graph-2d';
import type { ColorScheme, ToolExecution } from '../types';
import { fileActivityFromTools, type FileActivity } from './fileActivityGraph';
import { layoutFileActivity, type ActivityNode, type ActivityLink } from './fileActivityLayout';
import { easedPoint, recentActivityIntensity, stepActivityNodes, transitionActivityNodes, type NodeTransition } from './fileActivityMotion';
import styles from './BuildFileMap.module.css';

const palette = { read: '#60a5fa', write: '#34d399', delete: '#fbbf24', error: '#fb7185' };
const actionLabels = { read: 'Read', write: 'Edited', delete: 'Deleted' };
const ongoingLabels = { read: 'Reading', write: 'Editing', delete: 'Deleting' };

export default function BuildFileMap({ executions, active, colors, isDark, onOpenFile }: {
  executions: readonly ToolExecution[];
  active: boolean;
  colors: ColorScheme;
  isDark: boolean;
  onOpenFile?: (path: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const graph = useRef<ForceGraphMethods<ActivityNode, ActivityLink> | undefined>(undefined);
  const previousNodes = useRef(new Map<string, ActivityNode>());
  const transitions = useRef(new Map<string, NodeTransition>());
  const observed = useRef<Map<string, string> | null>(null);
  const lastEventPath = useRef<string | null>(null);
  const flashes = useRef(new Map<string, number>());
  const clock = useRef({ pausedAt: null as number | null, offset: 0 });
  const camera = useRef('');
  const agent = useRef({ initialized: false, path: null as string | null, from: { x: 0, y: 0 }, point: { x: 0, y: 0 }, startedAt: 0 });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [paused, setPaused] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const reducedMotion = useReducedMotion();
  const now = useCallback(() => (clock.current.pausedAt ?? performance.now()) - clock.current.offset, []);
  const togglePause = () => {
    const at = performance.now();
    if (paused) {
      clock.current.offset += at - (clock.current.pausedAt ?? at);
      clock.current.pausedAt = null;
    } else clock.current.pausedAt = at;
    setPaused(!paused);
  };
  const activity = useMemo(() => fileActivityFromTools(executions), [executions]);
  const selectedFile = activity.files.find(file => file.path === selected);
  const currentFile = [...activity.files].reverse().find(file => active && file.status === 'executing');
  const topology = activity.files.map(file => file.path).sort().join('\0');
  const filesByPath = useMemo(() => new Map(activity.files.map(file => [file.path, file])), [activity]);
  const color = useCallback((file: FileActivity) => file.status === 'error' ? palette.error : palette[file.action], []);
  const layout = useMemo(() => layoutFileActivity(activity.files), [activity]);
  const graphData = useMemo(() => {
    const parents = new Map(layout.links.map(link => [String(link.target), String(link.source)]));
    const nodes = transitionActivityNodes(layout.nodes, parents, previousNodes.current, transitions.current, now(), active && !reducedMotion && previousNodes.current.size > 0);
    previousNodes.current = new Map(nodes.map(node => [node.id, node]));
    return { nodes, links: layout.links.map(link => ({ ...link })) };
  }, [layout, active, now, reducedMotion]);
  const extentX = Math.max(80, ...layout.nodes.map(node => Math.abs(node.x))) + 165;
  const extentY = Math.max(50, ...layout.nodes.map(node => Math.abs(node.y))) + 60;
  const fit = useCallback((allowZoomIn = true, duration = paused || reducedMotion ? 0 : 650) => {
    const api = graph.current;
    if (!api || !size.width || !size.height) return;
    const scale = Math.max(0.12, Math.min(1.35, (size.width - 72) / (extentX * 2), (size.height - 140) / (extentY * 2)));
    if (allowZoomIn || api.zoom() > scale) {
      api.centerAt(0, 0, duration);
      api.zoom(scale, duration);
    }
  }, [extentX, extentY, paused, reducedMotion, size]);

  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) });
    });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const viewport = `${size.width}:${size.height}`;
    const resized = camera.current !== viewport;
    camera.current = viewport;
    const frame = requestAnimationFrame(() => fit(resized, resized || paused || reducedMotion ? 0 : 650));
    return () => cancelAnimationFrame(frame);
  }, [size.width, size.height, topology, fit, paused, reducedMotion]);
  useEffect(() => {
    const next = new Map(activity.files.map(file => [file.path, `${file.action}:${file.status}:${file.touches}`]));
    const changed = observed.current ? activity.files.filter(file => observed.current!.get(file.path) !== next.get(file.path)) : [];
    observed.current = next;
    if (changed.length && active) lastEventPath.current = changed.at(-1)!.path;
    for (const path of flashes.current.keys()) if (!next.has(path)) flashes.current.delete(path);
    if (!active || paused || reducedMotion || !changed.length) return;
    const at = now();
    changed.forEach(file => flashes.current.set(file.path, at));
    const frame = requestAnimationFrame(() => {
      for (const link of graphData.links) {
        if (changed.some(file => link.paths.includes(file.path))) graph.current?.emitParticle(link);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activity, active, now, paused, reducedMotion, graphData]);
  const signal = useCallback((paths: string[]) => {
    const files = paths.map(path => filesByPath.get(path)).filter((file): file is FileActivity => Boolean(file));
    return files.find(file => active && file.status === 'executing')
      ?? files.find(file => active && !reducedMotion && recentActivityIntensity(now() - (flashes.current.get(file.path) ?? -Infinity)) > 0)
      ?? files.find(file => file.path === selected);
  }, [active, filesByPath, now, reducedMotion, selected]);
  const intensity = useCallback((file: FileActivity) => {
    if (file.path === selected || (active && file.status === 'executing')) return 1;
    return active ? recentActivityIntensity(now() - (flashes.current.get(file.path) ?? -Infinity)) : 0;
  }, [active, now, selected]);
  const particleStrength = useCallback((link: ActivityLink) => {
    if (!active || paused || reducedMotion) return 0;
    return Math.max(0, ...link.paths.map(path => filesByPath.get(path)?.status === 'executing'
      ? 1 : recentActivityIntensity(now() - (flashes.current.get(path) ?? -Infinity))));
  }, [active, filesByPath, now, paused, reducedMotion]);
  const paintNode = useCallback((node: NodeObject<ActivityNode>, ctx: CanvasRenderingContext2D, scale: number) => {
    const x = node.x ?? 0, y = node.y ?? 0;
    const file = node.file;
    const hot = signal(node.paths);
    const ink = file ? color(file) : hot ? color(hot) : colors.textSecondary;
    ctx.save();
    if (node.kind === 'agent') {
      if (Math.hypot(agent.current.point.x - x, agent.current.point.y - y) > 35) {
        ctx.strokeStyle = colors.textSecondary; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke();
        ctx.font = '10px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = colors.textSecondary; ctx.fillText('project', x, y + 19);
      }
      ctx.restore();
      return;
    }
    const warmth = hot ? intensity(hot) : 0;
    const arrival = node.opacity ?? 1;
    ctx.globalAlpha = (file?.status === 'error' ? 1 : 0.65 + warmth * 0.35) * arrival;
    if (file && hot) {
      const animated = !paused && !reducedMotion && active && file.status === 'executing';
      const radius = animated ? 10 + Math.sin(now() / 220) * 2 : 10;
      ctx.strokeStyle = ink; ctx.lineWidth = 1 / scale;
      ctx.globalAlpha = (animated ? 0.45 : 0.25 * warmth) * arrival;
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = (0.65 + warmth * 0.35) * arrival;
      ctx.shadowColor = ink; ctx.shadowBlur = 9 * warmth;
    }
    ctx.fillStyle = ink;
    ctx.beginPath(); ctx.arc(x, y, file ? 4.5 : 3, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.textBaseline = 'middle';
    ctx.textAlign = node.kind === 'folder' ? 'center' : node.side < 0 ? 'right' : 'left';
    ctx.font = file ? '500 13px system-ui' : '10px system-ui';
    ctx.fillStyle = file || hot ? colors.text : colors.textSecondary;
    let label = node.label;
    while (ctx.measureText(label).width > (file ? 146 : 92) && label.length > 2) label = label.slice(0, -2) + '…';
    ctx.fillText(label, file ? x + node.side * 14 : x, file ? y : y - 15);
    if (file && hot) {
      ctx.font = '9px system-ui'; ctx.fillStyle = ink;
      ctx.fillText(file.status === 'error' ? 'FAILED' : active && file.status === 'executing' ? ongoingLabels[file.action].toUpperCase() : actionLabels[file.action].toUpperCase(), x + node.side * 14, y + 17);
    }
    ctx.restore();
  }, [active, color, colors, intensity, now, paused, reducedMotion, signal]);
  const stepFrame = useCallback(() => {
    stepActivityNodes(graphData.nodes, transitions.current, now(), Boolean(reducedMotion) || !active);
  }, [active, graphData.nodes, now, reducedMotion]);
  const paintAgent = useCallback((ctx: CanvasRenderingContext2D) => {
    const at = now();
    const path = currentFile?.path ?? lastEventPath.current;
    const target = graphData.nodes.find(node => node.file?.path === path);
    const file = target?.file;
    const aim = target ? { x: target.x - target.side * 43, y: target.y - 33 } : { x: 0, y: 0 };
    const marker = agent.current;
    if (!marker.initialized || reducedMotion || !active) {
      Object.assign(marker, { initialized: true, path: path ?? null, from: aim, point: aim, startedAt: at - 800 });
    } else if (!paused) {
      if (marker.path !== path) Object.assign(marker, { path: path ?? null, from: { ...marker.point }, startedAt: at });
      marker.point = easedPoint(marker.from, aim, at - marker.startedAt, 800);
    }
    const busy = Boolean(active && file && (file.status === 'executing' || (!reducedMotion && recentActivityIntensity(at - (flashes.current.get(file.path) ?? -Infinity)) > 0)));
    const moving = busy && !paused && !reducedMotion;
    const point = { x: marker.point.x, y: marker.point.y + (moving ? Math.sin(at / 330) * 1.8 : 0) };
    ctx.save();
    if (target && file && busy) {
      const ink = color(file);
      const control = { x: point.x, y: target.y };
      ctx.beginPath(); ctx.moveTo(point.x, point.y); ctx.quadraticCurveTo(control.x, control.y, target.x, target.y);
      ctx.strokeStyle = ink; ctx.globalAlpha = reducedMotion ? 0.4 : 0.65 * intensity(file); ctx.lineWidth = 1.8;
      ctx.shadowColor = ink; ctx.shadowBlur = reducedMotion ? 0 : 7; ctx.stroke(); ctx.shadowBlur = 0;
      if (moving) for (let index = 0; index < 3; index++) {
        const t = (at / 750 + index / 3) % 1;
        const x = (1 - t) ** 2 * point.x + 2 * (1 - t) * t * control.x + t ** 2 * target.x;
        const y = (1 - t) ** 2 * point.y + 2 * (1 - t) * t * control.y + t ** 2 * target.y;
        ctx.globalAlpha = 0.85; ctx.fillStyle = '#f0f7ff'; ctx.beginPath(); ctx.arc(x, y, 1.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1; ctx.fillStyle = isDark ? '#183860' : '#dbeafe'; ctx.strokeStyle = '#7db6ff'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(point.x - 15, point.y - 15, 30, 30, 7); ctx.fill(); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold 17px system-ui'; ctx.fillStyle = isDark ? '#eff6ff' : '#1d4ed8'; ctx.fillText('C', point.x, point.y);
    ctx.font = '10px system-ui'; ctx.fillStyle = colors.textSecondary; ctx.fillText('Codebase', point.x, point.y - 26);
    ctx.restore();
  }, [active, color, colors.textSecondary, currentFile, graphData.nodes, intensity, isDark, now, paused, reducedMotion]);

  return <div ref={host} className={styles.root} data-testid="build-file-map" style={{
    '--map-bg': isDark ? '#0b0f15' : '#f7f9fc', '--map-panel': colors.panelBg,
    '--map-text': colors.text, '--map-muted': colors.textSecondary, '--map-border': colors.border,
  } as CSSProperties}>
    <div className={styles.toolbar}>
      <div className={styles.heading}>
        <span className={styles.count}>{activity.total > activity.files.length ? `${activity.files.length} / ${activity.total}` : activity.total} files touched</span>
        {currentFile && <span className={styles.current} style={{ color: color(currentFile) }}><i />{ongoingLabels[currentFile.action]} <code>{currentFile.path}</code></span>}
      </div>
      <div className={styles.controls}>
        <Tooltip label="Fit file map"><ActionIcon aria-label="Fit file map" variant="subtle" onClick={() => fit()}><IconFocusCentered size={16} /></ActionIcon></Tooltip>
        <Tooltip label={paused ? 'Resume animation' : 'Pause animation'}><ActionIcon aria-label={paused ? 'Resume animation' : 'Pause animation'} aria-pressed={paused} variant="subtle" onClick={togglePause}>{paused ? <IconPlayerPlay size={16} /> : <IconPlayerPause size={16} />}</ActionIcon></Tooltip>
      </div>
    </div>
    <div className={styles.canvas} role="img" aria-label={`Agent activity map, ${activity.total} files touched`}>
      {size.width > 0 && size.height > 0 && <ForceGraph2D<ActivityNode, ActivityLink>
        ref={graph} width={size.width} height={size.height} graphData={graphData}
        backgroundColor="transparent" nodeRelSize={110} nodeCanvasObject={paintNode} nodeLabel={() => ''} linkLabel={() => ''}
        nodePointerAreaPaint={(node, ink, ctx) => { if (!node.file) return; ctx.fillStyle = ink; ctx.fillRect(node.x + (node.side < 0 ? -162 : -10), node.y - 14, 172, 32); }}
        linkColor={link => { const file = signal(link.paths); return file ? color(file) + Math.round(55 + intensity(file) * 145).toString(16).padStart(2, '0') : isDark ? '#34435488' : '#a6b5c588'; }}
        linkWidth={link => signal(link.paths) ? 1.5 : 0.8} linkCurvature={0.12}
        linkDirectionalParticles={link => particleStrength(link) > 0 ? 2 : 0}
        linkDirectionalParticleColor={link => { const file = signal(link.paths); return file ? color(file) : palette.read; }}
        // force-graph retains cycling particles between updates; fade their
        // per-frame width too so cached particles cannot outlive real activity.
        linkDirectionalParticleWidth={link => particleStrength(link) * 3} linkDirectionalParticleSpeed={0.008}
        autoPauseRedraw={!active || paused || Boolean(reducedMotion)}
        onRenderFramePre={stepFrame} onRenderFramePost={paintAgent}
        minZoom={0.12} maxZoom={3} cooldownTicks={0} warmupTicks={1} enableNodeDrag={false}
        onNodeClick={node => setSelected(node.file?.path ?? null)} onBackgroundClick={() => setSelected(null)}
      />}
    </div>
    {!activity.total && <div className={styles.empty}>Waiting for file activity</div>}
    {selectedFile && <div className={styles.selection}>
      <code>{selectedFile.path}</code><small>{selectedFile.status === 'error' ? 'Failed' : selectedFile.status === 'executing' && active ? 'In progress' : actionLabels[selectedFile.action]}</small>
      {onOpenFile && selectedFile.action !== 'delete' && <Tooltip label="Open file"><ActionIcon aria-label={`Open ${selectedFile.path}`} variant="subtle" onClick={() => onOpenFile(selectedFile.path)}><IconFileCode size={16} /></ActionIcon></Tooltip>}
      <Tooltip label="Close file details"><ActionIcon aria-label="Close file details" variant="subtle" onClick={() => setSelected(null)}><IconX size={16} /></ActionIcon></Tooltip>
    </div>}
    <div className={styles.legend}>{(['read', 'write', 'error'] as const).map(kind => <span key={kind}><i style={{ background: palette[kind] }} />{kind === 'read' ? 'Read' : kind === 'write' ? 'Write' : 'Error'}</span>)}</div>
    <div className={styles.accessible} aria-label="Files touched">
      {activity.files.map(file => <button key={file.id} onClick={() => setSelected(file.path)}>{file.path}: {file.status === 'error' ? 'Failed' : actionLabels[file.action]}</button>)}
    </div>
  </div>;
}
