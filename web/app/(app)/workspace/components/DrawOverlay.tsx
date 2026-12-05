'use client';

import { useRef, useCallback, useEffect } from 'react';
import { Tooltip } from '@mantine/core';
import { IconPencil, IconArrowUpRight, IconTrash, IconArrowBackUp } from '@tabler/icons-react';
import type { DrawTool, DrawStroke } from '../hooks/useDraw';

interface DrawOverlayProps {
  active: boolean;
  strokes: DrawStroke[];
  currentStrokeGetter: () => DrawStroke | null;
  tool: DrawTool;
  color: string;
  strokeWidth: number;
  isDrawing: boolean;
  onToolChange: (tool: DrawTool) => void;
  onColorChange: (color: string) => void;
  onStartStroke: (x: number, y: number) => DrawStroke;
  onAddPoint: (x: number, y: number) => void;
  onEndStroke: () => void;
  onUndo: () => void;
  onClear: () => void;
  isDark?: boolean;
}

function renderStroke(ctx: CanvasRenderingContext2D, stroke: DrawStroke) {
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) return;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.tool === 'pen') {
    ctx.beginPath();
    ctx.moveTo(stroke.points[0]!.x, stroke.points[0]!.y);
    for (let i = 1; i < stroke.points.length; i++) {
      ctx.lineTo(stroke.points[i]!.x, stroke.points[i]!.y);
    }
    ctx.stroke();
  } else if (stroke.tool === 'arrow') {
    const start = stroke.points[0]!;
    const end = stroke.points[stroke.points.length - 1]!;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const headLen = Math.max(12, stroke.strokeWidth * 4);
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - headLen * Math.cos(angle - Math.PI / 6), end.y - headLen * Math.sin(angle - Math.PI / 6));
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - headLen * Math.cos(angle + Math.PI / 6), end.y - headLen * Math.sin(angle + Math.PI / 6));
    ctx.stroke();
  }
}

export function DrawOverlay({
  active,
  strokes,
  currentStrokeGetter,
  tool,
  color,
  isDrawing,
  onToolChange,
  onColorChange,
  onStartStroke,
  onAddPoint,
  onEndStroke,
  onUndo,
  onClear,
}: DrawOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number>(0);

  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }, []);

  useEffect(() => {
    if (!active) return;
    resizeCanvas();
    const observer = new ResizeObserver(resizeCanvas);
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [active, resizeCanvas]);

  const renderAll = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    for (const stroke of Array.isArray(strokes) ? strokes : []) renderStroke(ctx, stroke);
    const current = currentStrokeGetter();
    if (current) renderStroke(ctx, current);
  }, [strokes, currentStrokeGetter]);

  useEffect(() => {
    if (!active && strokes.length === 0) return;
    renderAll();
  }, [active, strokes, renderAll]);

  useEffect(() => {
    if (!isDrawing) return;
    const tick = () => {
      renderAll();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isDrawing, renderAll]);

  const getPos = useCallback((e: React.PointerEvent): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    if (!active) return;
    const pos = getPos(e);
    if (!pos) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    onStartStroke(pos.x, pos.y);
  }, [active, getPos, onStartStroke]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!isDrawing) return;
    const pos = getPos(e);
    if (!pos) return;
    onAddPoint(pos.x, pos.y);
  }, [isDrawing, getPos, onAddPoint]);

  const handlePointerUp = useCallback(() => {
    if (isDrawing) onEndStroke();
  }, [isDrawing, onEndStroke]);

  const safeStrokes = Array.isArray(strokes) ? strokes : [];

  if (!active && safeStrokes.length === 0) return null;

  return (
    <div
      ref={containerRef}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: active ? 20 : -1,
        pointerEvents: active ? 'auto' : 'none',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          cursor: active ? 'crosshair' : undefined,
          pointerEvents: active ? 'auto' : 'none',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      />

      {active && (
        <div className="draw-toolbar" onClick={(e) => e.stopPropagation()}>
          <Tooltip label="Pen" position="bottom" withArrow openDelay={200}>
            <button
              type="button"
              className={`vet-btn${tool === 'pen' ? ' vet-btn--active' : ''}`}
              onClick={() => onToolChange('pen')}
              aria-label="Pen tool"
            >
              <IconPencil size={14} />
            </button>
          </Tooltip>
          <Tooltip label="Arrow" position="bottom" withArrow openDelay={200}>
            <button
              type="button"
              className={`vet-btn${tool === 'arrow' ? ' vet-btn--active' : ''}`}
              onClick={() => onToolChange('arrow')}
              aria-label="Arrow tool"
            >
              <IconArrowUpRight size={14} />
            </button>
          </Tooltip>

          <div className="vet-divider" />

          {['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#8b5cf6', '#ffffff'].map((c) => (
            <button
              key={c}
              type="button"
              className={`draw-color-btn${color === c ? ' draw-color-btn--active' : ''}`}
              style={{ backgroundColor: c }}
              onClick={() => onColorChange(c)}
              aria-label={`Color ${c}`}
            />
          ))}

          <div className="vet-divider" />

          <Tooltip label="Undo" position="bottom" withArrow openDelay={200}>
            <button type="button" className="vet-btn" onClick={onUndo} disabled={safeStrokes.length === 0} aria-label="Undo">
              <IconArrowBackUp size={14} />
            </button>
          </Tooltip>
          <Tooltip label="Clear all" position="bottom" withArrow openDelay={200}>
            <button type="button" className="vet-btn" onClick={onClear} disabled={safeStrokes.length === 0} aria-label="Clear all">
              <IconTrash size={14} />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
