'use client';

import { useEffect, useRef, useState, useCallback } from 'react';

export type MermaidTheme = 'default' | 'dark' | 'neutral' | 'forest' | 'base';

interface UseDiagramRendererOptions {
  source: string;
  theme: MermaidTheme;
  debounceMs?: number;
}

interface UseDiagramRendererResult {
  svgRef: React.RefObject<HTMLDivElement | null>;
  svg: string;
  error: string | null;
  isRendering: boolean;
  rerender: () => void;
  exportSvg: (fileName: string) => void;
  exportPng: (fileName: string, scale?: number) => void;
  copySvg: () => Promise<void>;
}

let mermaidModule: typeof import('mermaid') | null = null;
let initPromise: Promise<void> | null = null;
let renderCounter = 0;

async function ensureMermaid(theme: MermaidTheme): Promise<typeof import('mermaid')> {
  if (!mermaidModule) {
    mermaidModule = await import('mermaid');
  }

  if (!initPromise) {
    initPromise = (async () => {
      mermaidModule!.default.initialize({
        startOnLoad: false,
        theme,
        securityLevel: 'strict',
        fontFamily: "'Inter', system-ui, sans-serif",
        logLevel: 4,
        flowchart: {
          useMaxWidth: true,
          htmlLabels: true,
          curve: 'basis',
        },
        sequence: {
          useMaxWidth: true,
          showSequenceNumbers: false,
        },
        gantt: {
          useMaxWidth: true,
        },
      });
    })();
  }

  await initPromise;
  return mermaidModule!;
}

export function useDiagramRenderer(options: UseDiagramRendererOptions): UseDiagramRendererResult {
  const { source, theme, debounceMs = 300 } = options;
  const svgRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastSourceRef = useRef<string>('');

  const renderDiagram = useCallback(async (src: string) => {
    if (!src.trim()) {
      setSvg('');
      setError(null);
      return;
    }

    setIsRendering(true);
    setError(null);

    try {
      const mermaid = await ensureMermaid(theme);
      renderCounter++;
      const id = `mermaid-diagram-${renderCounter}`;

      // Re-initialize with current theme if changed
      mermaid.default.initialize({
        startOnLoad: false,
        theme,
        securityLevel: 'strict',
        fontFamily: "'Inter', system-ui, sans-serif",
        logLevel: 'error' as const,
      });

      const { svg: rendered } = await mermaid.default.render(id, src);
      setSvg(rendered);
      setError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to render diagram';
      // Clean up mermaid error messages
      const cleaned = message
        .replace(/No diagram type detected[\s\S]*/,  'Invalid diagram syntax')
        .replace(/Syntax error in[\s\S]*?line (\d+)/, 'Syntax error on line $1')
        .slice(0, 300);
      setError(cleaned);
    } finally {
      setIsRendering(false);
    }
  }, [theme]);

  // Debounced rendering on source change
  useEffect(() => {
    if (source === lastSourceRef.current && svg) return;
    lastSourceRef.current = source;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    // Render immediately on first load, debounce subsequent changes
    if (!svg && !error) {
      renderDiagram(source);
    } else {
      debounceTimerRef.current = setTimeout(() => {
        renderDiagram(source);
      }, debounceMs);
    }

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [source, debounceMs, renderDiagram]); // eslint-disable-line react-hooks/exhaustive-deps

  const rerender = useCallback(() => {
    renderDiagram(source);
  }, [source, renderDiagram]);

  const exportSvg = useCallback((fileName: string) => {
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${fileName.replace(/\.\w+$/, '')}.svg`;
    link.click();
    URL.revokeObjectURL(url);
  }, [svg]);

  const exportPng = useCallback((fileName: string, scale = 2) => {
    if (!svg) return;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    img.onload = () => {
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);

      canvas.toBlob((blob) => {
        if (!blob) return;
        const pngUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `${fileName.replace(/\.\w+$/, '')}.png`;
        link.click();
        URL.revokeObjectURL(pngUrl);
        URL.revokeObjectURL(url);
      }, 'image/png');
    };
    img.src = url;
  }, [svg]);

  const copySvg = useCallback(async () => {
    if (!svg) return;
    await navigator.clipboard.writeText(svg);
  }, [svg]);

  return {
    svgRef,
    svg,
    error,
    isRendering,
    rerender,
    exportSvg,
    exportPng,
    copySvg,
  };
}
