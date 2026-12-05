'use client';

import { useEffect, useRef, useState } from 'react';
import {
  IconAdjustmentsHorizontal,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
} from '@tabler/icons-react';
import {
  CREATE_BLANK_STARTING_POINT,
  CREATE_LOOKS,
  CREATE_STARTING_POINTS,
  type CreateLookId,
  type CreateStartingPointId,
} from '@/lib/createDraft';
import { STARTING_POINT_ICONS } from './startingPointIcons';
import { CreatePreview } from './CreatePreview';
import type { CreateComposerController } from './CreateComposer';
import './createOptionsMenu.css';

/** Blank first so "no shape" is a real choice, not just the absent default. */
const SHAPES = [CREATE_BLANK_STARTING_POINT, ...CREATE_STARTING_POINTS];

type Section = 'root' | 'type' | 'look';

interface CreateOptionsMenuProps {
  controller: CreateComposerController;
}

export function CreateOptionsMenu({ controller }: CreateOptionsMenuProps) {
  const {
    lookId,
    setLookId,
    startingPointId,
    chooseStartingPoint,
    selectedLook,
    selectedStartingPoint,
  } = controller;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(false);
  const [section, setSection] = useState<Section>('root');
  const [peekShape, setPeekShape] = useState<CreateStartingPointId | null>(null);
  const [peekLook, setPeekLook] = useState<CreateLookId | null>(null);

  const close = () => {
    setOpened(false);
    setSection('root');
    setPeekShape(null);
    setPeekLook(null);
  };

  // Always reopen on the root list. Without this the menu reappears inside
  // whichever panel it was last left in, which reads as a stuck menu.
  const open = () => {
    setSection('root');
    setPeekShape(null);
    setPeekLook(null);
    setOpened(true);
  };

  // The panel previews whatever the pointer is on, falling back to the
  // committed choice, so hovering is a no-risk way to compare options.
  const shownShape = SHAPES.find((point) => point.id === (peekShape ?? startingPointId))
    ?? CREATE_BLANK_STARTING_POINT;
  const shownLook = CREATE_LOOKS.find((look) => look.id === (peekLook ?? lookId))
    ?? CREATE_LOOKS[0]!;

  // A blank canvas has no layout to colour, so the look panel would preview an
  // empty rectangle. Borrow a representative layout just to show the palette.
  const previewShape = section === 'look' && shownShape.id === 'blank'
    ? 'web-app'
    : shownShape.id;

  // Dismiss on an outside press or Escape. pointerdown (not click) so a press
  // that starts outside closes the menu before it can activate anything.
  useEffect(() => {
    if (!opened) return undefined;

    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [opened]);

  return (
    <div className="create-menu-wrap" ref={wrapperRef}>
      <button
        type="button"
        className="create-icon-button"
        data-active={opened || undefined}
        onClick={() => (opened ? close() : open())}
        aria-label="Draft options"
        aria-expanded={opened}
        aria-haspopup="menu"
        title="Draft options"
      >
        <IconAdjustmentsHorizontal size={17} aria-hidden="true" />
      </button>

      {opened && (
        <div className="create-menu" data-section={section} role="menu">
          {section === 'root' && (
            <div className="create-menu-list">
              <button
                type="button"
                className="create-menu-row"
                onClick={() => setSection('type')}
                aria-label="App type"
              >
                <span className="create-menu-row-label">Type</span>
                <span className="create-menu-row-value">{selectedStartingPoint.label}</span>
                <IconChevronRight size={13} aria-hidden="true" />
              </button>

              <button
                type="button"
                className="create-menu-row"
                onClick={() => setSection('look')}
                aria-label="Look"
              >
                <span className="create-menu-row-label">Look</span>
                <span className="create-look-swatches" aria-hidden="true">
                  {selectedLook.swatches.map((color) => (
                    <i key={color} style={{ backgroundColor: color }} />
                  ))}
                </span>
                <span className="create-menu-row-value">{selectedLook.label}</span>
                <IconChevronRight size={13} aria-hidden="true" />
              </button>
            </div>
          )}

          {section === 'type' && (
            <div className="create-menu-panel">
              <div className="create-menu-options">
                <button
                  type="button"
                  className="create-menu-back"
                  onClick={() => setSection('root')}
                >
                  <IconChevronLeft size={13} aria-hidden="true" />
                  Type
                </button>
                {SHAPES.map((point) => {
                  const Icon = STARTING_POINT_ICONS[point.icon];
                  const selected = point.id === startingPointId;
                  return (
                    <button
                      type="button"
                      className="create-menu-option"
                      data-selected={selected || undefined}
                      aria-pressed={selected}
                      key={point.id}
                      onMouseEnter={() => setPeekShape(point.id)}
                      onFocus={() => setPeekShape(point.id)}
                      onClick={() => {
                        chooseStartingPoint(point.id, point.example);
                        close();
                      }}
                      style={{ '--option-accent': point.accent } as React.CSSProperties}
                    >
                      <Icon size={15} stroke={1.7} aria-hidden="true" />
                      <span className="create-menu-option-label">{point.label}</span>
                      {selected && <IconCheck size={13} stroke={2.6} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>

              <div className="create-menu-preview">
                <CreatePreview shape={previewShape} look={shownLook} />
                <strong>{shownShape.label}</strong>
                <span>{shownShape.description}</span>
              </div>
            </div>
          )}

          {section === 'look' && (
            <div className="create-menu-panel">
              <div className="create-menu-options">
                <button
                  type="button"
                  className="create-menu-back"
                  onClick={() => setSection('root')}
                >
                  <IconChevronLeft size={13} aria-hidden="true" />
                  Look
                </button>
                {CREATE_LOOKS.map((look) => {
                  const selected = look.id === lookId;
                  return (
                    <button
                      type="button"
                      className="create-menu-option"
                      data-selected={selected || undefined}
                      aria-pressed={selected}
                      key={look.id}
                      onMouseEnter={() => setPeekLook(look.id)}
                      onFocus={() => setPeekLook(look.id)}
                      onClick={() => {
                        setLookId(look.id);
                        close();
                      }}
                    >
                      <span className="create-look-swatches" aria-hidden="true">
                        {look.swatches.map((color) => (
                          <i key={color} style={{ backgroundColor: color }} />
                        ))}
                      </span>
                      <span className="create-menu-option-label">{look.label}</span>
                      {selected && <IconCheck size={13} stroke={2.6} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>

              <div className="create-menu-preview">
                <CreatePreview shape={previewShape} look={shownLook} />
                <strong>{shownLook.label}</strong>
                <span>{shownLook.description}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
