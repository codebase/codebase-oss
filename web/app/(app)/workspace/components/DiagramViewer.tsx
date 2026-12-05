'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { Box, Center, Text, Stack, Loader, Group, ActionIcon, Tooltip, SegmentedControl, Menu } from '@mantine/core';
import {
  IconArrowsMaximize, IconZoomIn, IconZoomOut, IconFileExport,
  IconPhoto, IconCopy, IconCheck, IconMoonStars, IconCode,
  IconSchema, IconEye, IconAlertTriangle,
} from '@tabler/icons-react';
import { CopyButton } from '@mantine/core';
import DOMPurify from 'isomorphic-dompurify';
import { useDiagramRenderer } from '../hooks/useDiagramRenderer';
import type { MermaidTheme } from '../hooks/useDiagramRenderer';
import type { ColorScheme } from '../types';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 5.0;
const ZOOM_STEP = 0.25;
const ZOOM_WHEEL_SENSITIVITY = 0.001;
const MERMAID_THEMES: MermaidTheme[] = ['default', 'dark', 'neutral', 'forest'];

export type DiagramViewMode = 'code' | 'preview' | 'split';

interface DiagramViewerProps {
  source: string;
  fileName: string;
  isDark: boolean;
  colors: ColorScheme;
  viewMode: DiagramViewMode;
  onViewModeChange: (mode: DiagramViewMode) => void;
  onSourceChange?: (newSource: string) => void;
}

export function DiagramViewer({
  source,
  fileName,
  isDark,
  colors,
  viewMode,
  onViewModeChange,
}: DiagramViewerProps) {
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [mermaidTheme, setMermaidTheme] = useState<MermaidTheme>(isDark ? 'dark' : 'default');

  const containerRef = useRef<HTMLDivElement>(null);
  const svgContainerRef = useRef<HTMLDivElement>(null);

  const { svg, error, isRendering, exportSvg, exportPng } = useDiagramRenderer({
    source,
    theme: mermaidTheme,
  });

  // Update theme when dark mode changes
  useEffect(() => {
    setMermaidTheme(isDark ? 'dark' : 'default');
  }, [isDark]);

  // ─── Zoom controls ──────────────────────────────────────────────
  const handleZoomIn = useCallback(() => {
    setZoom(prev => Math.min(MAX_ZOOM, prev + ZOOM_STEP));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom(prev => Math.max(MIN_ZOOM, prev - ZOOM_STEP));
  }, []);

  const handleFit = useCallback(() => {
    if (!containerRef.current || !svgContainerRef.current) return;
    const svgEl = svgContainerRef.current.querySelector('svg');
    if (!svgEl) {
      setZoom(1);
      setPanX(0);
      setPanY(0);
      return;
    }

    const container = containerRef.current.getBoundingClientRect();
    const padding = 40;
    const svgWidth = svgEl.viewBox?.baseVal?.width || svgEl.getBoundingClientRect().width;
    const svgHeight = svgEl.viewBox?.baseVal?.height || svgEl.getBoundingClientRect().height;

    const scaleX = (container.width - padding * 2) / svgWidth;
    const scaleY = (container.height - padding * 2) / svgHeight;
    const newZoom = Math.min(scaleX, scaleY, 1);

    const newPanX = (container.width - svgWidth * newZoom) / 2;
    const newPanY = (container.height - svgHeight * newZoom) / 2;

    setZoom(newZoom);
    setPanX(newPanX);
    setPanY(newPanY);
  }, []);

  // Auto-fit on first render
  useEffect(() => {
    if (svg && !error) {
      // Small delay to ensure SVG is in the DOM
      const timer = setTimeout(handleFit, 100);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [svg]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Wheel zoom ─────────────────────────────────────────────────
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (!e.metaKey && !e.ctrlKey) return;
    e.preventDefault();

    const delta = -e.deltaY * ZOOM_WHEEL_SENSITIVITY;
    const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom + delta * zoom));

    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      const scale = newZoom / zoom;
      setPanX(cursorX - (cursorX - panX) * scale);
      setPanY(cursorY - (cursorY - panY) * scale);
    }

    setZoom(newZoom);
  }, [zoom, panX, panY]);

  // ─── Pan (mouse drag) ──────────────────────────────────────────
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - panX, y: e.clientY - panY });
  }, [panX, panY]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isDragging) return;
    setPanX(e.clientX - dragStart.x);
    setPanY(e.clientY - dragStart.y);
  }, [isDragging, dragStart]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  // ─── Double-click zoom ─────────────────────────────────────────
  const handleDoubleClick = useCallback((e: React.MouseEvent) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const cursorX = e.clientX - rect.left;
    const cursorY = e.clientY - rect.top;

    const newZoom = Math.min(MAX_ZOOM, zoom * 2);
    const scale = newZoom / zoom;
    setPanX(cursorX - (cursorX - panX) * scale);
    setPanY(cursorY - (cursorY - panY) * scale);
    setZoom(newZoom);
  }, [zoom, panX, panY]);

  // ─── Theme cycling ─────────────────────────────────────────────
  const cycleTheme = useCallback(() => {
    const currentIndex = MERMAID_THEMES.indexOf(mermaidTheme);
    const nextIndex = (currentIndex + 1) % MERMAID_THEMES.length;
    setMermaidTheme(MERMAID_THEMES[nextIndex]!);
  }, [mermaidTheme]);

  // ─── Keyboard shortcuts ─────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!containerRef.current?.contains(document.activeElement) &&
          document.activeElement !== document.body) return;

      if ((e.metaKey || e.ctrlKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        handleZoomIn();
      } else if ((e.metaKey || e.ctrlKey) && e.key === '-') {
        e.preventDefault();
        handleZoomOut();
      } else if ((e.metaKey || e.ctrlKey) && e.key === '0') {
        e.preventDefault();
        handleFit();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleZoomIn, handleZoomOut, handleFit]);

  // ─── Toolbar ────────────────────────────────────────────────────
  const toolbar = (
    <Group
      px="sm"
      py={6}
      justify="space-between"
      align="center"
      wrap="nowrap"
      gap="xs"
      style={{
        borderBottom: `1px solid ${colors.border}`,
        backgroundColor: isDark ? '#0c0c0c' : '#eef0f4',
        flexShrink: 0,
        minHeight: 38,
      }}
    >
      {/* Left: File info */}
      <Group gap={6} align="center" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
        <IconSchema size={15} color="#22d3ee" />
        <Text size="xs" fw={600} c={colors.text} style={{ fontFamily: 'monospace', fontSize: 11 }}>
          {fileName}
        </Text>
        {isRendering && <Loader size={12} />}
      </Group>

      {/* Center: view mode */}
      <SegmentedControl
        size="xs"
        value={viewMode}
        onChange={(v) => onViewModeChange(v as DiagramViewMode)}
        data={[
          {
            value: 'code',
            label: (
              <Group gap={4} align="center" wrap="nowrap">
                <IconCode size={13} />
                <Text size="xs">Code</Text>
              </Group>
            ),
          },
          {
            value: 'preview',
            label: (
              <Group gap={4} align="center" wrap="nowrap">
                <IconEye size={13} />
                <Text size="xs">Preview</Text>
              </Group>
            ),
          },
          {
            value: 'split',
            label: (
              <Group gap={4} align="center" wrap="nowrap">
                <IconSchema size={13} />
                <Text size="xs">Split</Text>
              </Group>
            ),
          },
        ]}
        styles={{
          root: {
            backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)',
            border: `1px solid ${colors.border}`,
            borderRadius: 6,
            padding: 2,
          },
          label: { padding: '2px 8px', fontSize: 11 },
          indicator: {
            backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
            borderRadius: 4,
          },
        }}
      />

      {/* Right: actions */}
      <Group gap={4} align="center" wrap="nowrap" style={{ flexShrink: 0 }}>
        <Tooltip label={`Fit (⌘0)`} withArrow position="bottom" openDelay={300}>
          <ActionIcon size="sm" variant="subtle" color="gray" onClick={handleFit}>
            <IconArrowsMaximize size={14} />
          </ActionIcon>
        </Tooltip>

        <Tooltip label="Zoom in (⌘+)" withArrow position="bottom" openDelay={300}>
          <ActionIcon size="sm" variant="subtle" color="gray" onClick={handleZoomIn}>
            <IconZoomIn size={14} />
          </ActionIcon>
        </Tooltip>

        <Tooltip label="Zoom out (⌘-)" withArrow position="bottom" openDelay={300}>
          <ActionIcon size="sm" variant="subtle" color="gray" onClick={handleZoomOut}>
            <IconZoomOut size={14} />
          </ActionIcon>
        </Tooltip>

        <Text size="xs" c={colors.textMuted} style={{ minWidth: 40, textAlign: 'center', fontFamily: 'monospace', fontSize: 10 }}>
          {Math.round(zoom * 100)}%
        </Text>

        <Tooltip label={`Theme: ${mermaidTheme}`} withArrow position="bottom" openDelay={300}>
          <ActionIcon size="sm" variant="subtle" color="gray" onClick={cycleTheme}>
            <IconMoonStars size={14} />
          </ActionIcon>
        </Tooltip>

        <Menu shadow="md" width={160}>
          <Menu.Target>
            <Tooltip label="Export" withArrow position="bottom" openDelay={300}>
              <ActionIcon size="sm" variant="subtle" color="gray">
                <IconFileExport size={14} />
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconFileExport size={14} />} onClick={() => exportSvg(fileName)}>
              Export SVG
            </Menu.Item>
            <Menu.Item leftSection={<IconPhoto size={14} />} onClick={() => exportPng(fileName)}>
              Export PNG
            </Menu.Item>
            <CopyButton value={svg}>
              {({ copied, copy }) => (
                <Menu.Item
                  leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                  onClick={copy}
                >
                  {copied ? 'Copied!' : 'Copy SVG'}
                </Menu.Item>
              )}
            </CopyButton>
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Group>
  );

  // ─── Error state ────────────────────────────────────────────────
  const errorDisplay = error && (
    <Box
      style={{
        padding: '12px 16px',
        margin: 16,
        borderRadius: 8,
        background: isDark ? 'rgba(239, 68, 68, 0.08)' : 'rgba(239, 68, 68, 0.06)',
        border: `1px solid ${isDark ? 'rgba(239, 68, 68, 0.2)' : 'rgba(239, 68, 68, 0.15)'}`,
      }}
    >
      <Group gap={8} align="flex-start" wrap="nowrap">
        <IconAlertTriangle size={16} color="rgba(239, 68, 68, 0.8)" style={{ flexShrink: 0, marginTop: 2 }} />
        <Stack gap={4}>
          <Text size="xs" fw={600} c="red.5">Diagram Syntax Error</Text>
          <Text size="xs" c={colors.textMuted} style={{ fontFamily: 'monospace', fontSize: 10, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
            {error}
          </Text>
        </Stack>
      </Group>
    </Box>
  );

  // ─── Preview pane ───────────────────────────────────────────────
  const previewPane = (
    <Box
      ref={containerRef}
      style={{
        flex: 1,
        overflow: 'hidden',
        position: 'relative',
        cursor: isDragging ? 'grabbing' : 'grab',
        backgroundColor: isDark ? '#0c0816' : '#eef0f4',
      }}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onDoubleClick={handleDoubleClick}
      tabIndex={0}
    >
      {isRendering && !svg ? (
        <Center style={{ height: '100%' }}>
          <Stack align="center" gap="xs">
            <Loader size="sm" />
            <Text size="xs" c={colors.textMuted}>Rendering diagram…</Text>
          </Stack>
        </Center>
      ) : svg ? (
        <Box
          ref={svgContainerRef}
          style={{
            transform: `translate(${panX}px, ${panY}px) scale(${zoom})`,
            transformOrigin: '0 0',
            transition: isDragging ? 'none' : 'transform 0.15s ease',
            position: 'absolute',
            top: 0,
            left: 0,
          }}
          dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ['foreignObject'] }) }}
        />
      ) : !error ? (
        <Center style={{ height: '100%' }}>
          <Stack align="center" gap="xs">
            <IconSchema size={32} color={colors.textMuted} />
            <Text size="xs" c={colors.textMuted}>No diagram to render</Text>
          </Stack>
        </Center>
      ) : null}

      {errorDisplay}
    </Box>
  );

  // ─── Render based on view mode ─────────────────────────────────
  if (viewMode === 'code') return null; // Code mode handled by parent

  return (
    <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: colors.panelBg }}>
      {toolbar}
      {previewPane}
    </Box>
  );
}
