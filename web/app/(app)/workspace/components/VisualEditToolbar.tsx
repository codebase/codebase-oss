'use client';

import { Fragment } from 'react';
import { Tooltip } from '@mantine/core';
import {
  IconAdjustments,
  IconMessageDots,
  IconTextSize,
  IconAdjustmentsHorizontal,
  IconPencil,
  IconZoomScan,
  IconMinus,
  IconPlus,
  IconHandClick,
} from '@tabler/icons-react';
import type { VisualEditMode } from '../hooks/useVisualEditMode';
import type { ZoomState } from '../hooks/useZoom';

interface VisualEditToolbarProps {
  mode: VisualEditMode;
  onModeChange: (mode: VisualEditMode) => void;
  onPrimaryAction?: () => void;
  disabled?: boolean;
  commentCount?: number;
  isDark?: boolean;
  hasPendingChanges?: boolean;
  /** Zoom controls — only shown when zoom mode is active or zoom != 100% */
  zoom?: ZoomState;
  /** Use CSS class styling (Easy Mode) vs inline (Advanced Mode) */
  variant?: 'advanced' | 'easy';
  /**
   * Modes the host surface has actually mounted a handler for. A button here
   * with nothing behind it is worse than a missing one — it reads as broken
   * software. Omit to show every mode (advanced mode mounts them all).
   */
  enabledModes?: readonly VisualEditMode[];
}

const MODES: Array<{
  id: VisualEditMode;
  icon: typeof IconAdjustments;
  label: string;
  group: 'edit' | 'annotate' | 'view';
}> = [
  { id: 'select', icon: IconHandClick, label: 'Select', group: 'edit' },
  { id: 'tweaks', icon: IconAdjustments, label: 'Tweaks', group: 'edit' },
  { id: 'comment', icon: IconMessageDots, label: 'Comment', group: 'annotate' },
  { id: 'edit-text', icon: IconTextSize, label: 'Edit text', group: 'annotate' },
  { id: 'knobs', icon: IconAdjustmentsHorizontal, label: 'Knobs', group: 'annotate' },
  { id: 'draw', icon: IconPencil, label: 'Draw', group: 'annotate' },
  { id: 'zoom', icon: IconZoomScan, label: 'Zoom', group: 'view' },
];

export function VisualEditToolbar({
  mode,
  onModeChange,
  onPrimaryAction,
  disabled = false,
  commentCount = 0,
  isDark = true,
  hasPendingChanges = false,
  zoom,
  variant = 'advanced',
  enabledModes,
}: VisualEditToolbarProps) {
  const isEasy = variant === 'easy';
  const isEditing = mode !== 'none';
  const modes = enabledModes
    ? MODES.filter((m) => enabledModes.includes(m.id))
    : MODES;
  const activeLabel = MODES.find((m) => m.id === mode)?.label;
  const pillText = isEditing ? `Editor${activeLabel ? ` · ${activeLabel}` : ''}` : 'View';
  const handlePrimaryAction = () => {
    if (disabled) return;
    if (onPrimaryAction) {
      onPrimaryAction();
      return;
    }
    onModeChange(isEditing ? 'none' : (modes[0]?.id ?? 'none'));
  };

  return (
    <div className={`vet-toolbar${isDark ? '' : ' vet-toolbar--light'}`}>
      <Tooltip
        label={
          isEditing
            ? hasPendingChanges
              ? 'Save and submit selected change'
              : 'Exit editor mode'
            : 'Open Editor - Tweaks mode'
        }
        position="bottom"
        withArrow
        openDelay={300}
      >
        <button
          type="button"
          className={`vet-mode-pill ${isEditing ? 'vet-mode-pill--editor' : 'vet-mode-pill--view'}`}
          onClick={handlePrimaryAction}
          disabled={disabled}
          aria-live="polite"
          aria-label={isEditing ? 'Save and exit editor mode' : 'Open editor tweaks mode'}
        >
          <span className="vet-mode-pill__dot" />
          {pillText}
        </button>
      </Tooltip>
      <div className="vet-divider" />
      {modes.map(({ id, icon: Icon, label, group }, idx) => {
        const isActive = mode === id;
        const prevGroup = idx > 0 ? modes[idx - 1]?.group : null;
        const showDivider = prevGroup !== null && prevGroup !== group;

        return (
          <Fragment key={id}>
            {showDivider && (
              <div className="vet-divider" />
            )}
            <Tooltip label={label} position="bottom" withArrow openDelay={300}>
              <button
                type="button"
                className={`vet-btn${isActive ? ' vet-btn--active' : ''}${isEasy ? ' easy-viewport-btn' : ''}`}
                onClick={() => {
                  if (isActive && onPrimaryAction) {
                    onPrimaryAction();
                    return;
                  }
                  onModeChange(isActive ? 'none' : id);
                }}
                disabled={disabled}
                aria-label={label}
                aria-pressed={isActive}
              >
                <Icon size={isEasy ? 14 : 15} />
                {id === 'comment' && commentCount > 0 && (
                  <span className="vet-badge">{commentCount > 9 ? '9+' : commentCount}</span>
                )}
              </button>
            </Tooltip>
          </Fragment>
        );
      })}

      {/* Zoom controls — visible when zoom mode active */}
      {zoom && (mode === 'zoom' || zoom.zoomPct !== 100) && (
        <>
          <div className="vet-divider" />
          <Tooltip label="Zoom out" position="bottom" withArrow openDelay={300}>
            <button
              type="button"
              className={`vet-btn${isEasy ? ' easy-viewport-btn' : ''}`}
              onClick={zoom.zoomOut}
              disabled={disabled || zoom.zoomPct <= 25}
              aria-label="Zoom out"
            >
              <IconMinus size={13} />
            </button>
          </Tooltip>
          <span className="vet-zoom-pct">{zoom.zoomPct}%</span>
          <Tooltip label="Zoom in" position="bottom" withArrow openDelay={300}>
            <button
              type="button"
              className={`vet-btn${isEasy ? ' easy-viewport-btn' : ''}`}
              onClick={zoom.zoomIn}
              disabled={disabled || zoom.zoomPct >= 400}
              aria-label="Zoom in"
            >
              <IconPlus size={13} />
            </button>
          </Tooltip>
          {zoom.zoomPct !== 100 && (
            <Tooltip label="Reset zoom (Ctrl+0)" position="bottom" withArrow openDelay={300}>
              <button
                type="button"
                className={`vet-btn${isEasy ? ' easy-viewport-btn' : ''}`}
                onClick={zoom.resetZoom}
                aria-label="Reset zoom"
              >
                <span style={{ fontSize: 10, fontWeight: 600 }}>1:1</span>
              </button>
            </Tooltip>
          )}
        </>
      )}
    </div>
  );
}
