'use client';

import { useState, useCallback, useRef } from 'react';

export type DrawTool = 'pen' | 'arrow';

export interface DrawPoint {
  x: number;
  y: number;
}

export interface DrawStroke {
  id: string;
  tool: DrawTool;
  points: DrawPoint[];
  color: string;
  strokeWidth: number;
}

/**
 * Drawing state + undo stack for freehand pen/arrow on canvas overlay.
 */
export function useDraw() {
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [tool, setTool] = useState<DrawTool>('pen');
  const [color, setColor] = useState('#ef4444');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [isDrawing, setIsDrawing] = useState(false);
  const currentStroke = useRef<DrawStroke | null>(null);

  const startStroke = useCallback((x: number, y: number) => {
    const stroke: DrawStroke = {
      id: Math.random().toString(36).slice(2, 10),
      tool,
      points: [{ x, y }],
      color,
      strokeWidth,
    };
    currentStroke.current = stroke;
    setIsDrawing(true);
    return stroke;
  }, [tool, color, strokeWidth]);

  const addPoint = useCallback((x: number, y: number) => {
    if (!currentStroke.current) return;
    currentStroke.current.points.push({ x, y });
  }, []);

  const endStroke = useCallback(() => {
    let completed: DrawStroke | null = null;
    if (currentStroke.current && currentStroke.current.points.length > 1) {
      completed = { ...currentStroke.current, points: [...currentStroke.current.points] };
      setStrokes((prev) => [...prev, completed!]);
    }
    currentStroke.current = null;
    setIsDrawing(false);
    return completed;
  }, []);

  const undo = useCallback(() => {
    setStrokes((prev) => prev.slice(0, -1));
  }, []);

  const clearAll = useCallback(() => {
    setStrokes([]);
  }, []);

  const addRemoteStroke = useCallback((stroke: DrawStroke) => {
    if (!stroke?.id || !Array.isArray(stroke.points)) return;
    setStrokes((prev) => prev.some((item) => item.id === stroke.id) ? prev : [...prev, stroke]);
  }, []);

  const getCurrentStroke = useCallback(() => {
    return currentStroke.current;
  }, []);

  return {
    strokes,
    tool,
    setTool,
    color,
    setColor,
    strokeWidth,
    setStrokeWidth,
    isDrawing,
    startStroke,
    addPoint,
    endStroke,
    undo,
    clearAll,
    addRemoteStroke,
    getCurrentStroke,
  };
}
