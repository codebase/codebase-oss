'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

export function WorkspaceSplit({ first, second, vertical = false, collapsed = false, label, initial = 34 }: {
  first: ReactNode;
  second: ReactNode;
  vertical?: boolean;
  collapsed?: boolean;
  label: string;
  initial?: number;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(initial);
  const [dragging, setDragging] = useState(false);
  const clamp = (value: number) => Math.min(vertical ? 85 : 60, Math.max(vertical ? 25 : 24, value));

  useEffect(() => {
    if (!dragging) return;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = vertical ? 'row-resize' : 'col-resize';
    document.body.style.userSelect = 'none';
    const move = (event: PointerEvent) => {
      const rect = root.current?.getBoundingClientRect();
      if (!rect) return;
      const extent = vertical ? rect.height : rect.width;
      if (extent <= 0) return;
      const offset = vertical ? event.clientY - rect.top : event.clientX - rect.left;
      setSize(Math.min(vertical ? 85 : 60, Math.max(vertical ? 25 : 24, offset / extent * 100)));
    };
    const stop = () => setDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
    };
  }, [dragging, vertical]);

  return (
    <div ref={root} className={`workspace-split${vertical ? ' workspace-split--vertical' : ''}`}>
      {dragging && <div className="workspace-resize-shield" style={{ cursor: vertical ? 'row-resize' : 'col-resize' }} />}
      <div className="workspace-split-first" style={{ flexBasis: collapsed ? (vertical ? 'calc(100% - 36px)' : 40) : `${size}%` }}>{first}</div>
      {!collapsed && <div
        role="separator"
        aria-label={label}
        aria-orientation={vertical ? 'horizontal' : 'vertical'}
        aria-valuenow={Math.round(size)}
        aria-valuemin={vertical ? 25 : 24}
        aria-valuemax={vertical ? 85 : 60}
        tabIndex={0}
        className="workspace-split-handle"
        onPointerDown={(event) => { if (event.button === 0) { event.preventDefault(); setDragging(true); } }}
        onKeyDown={(event) => {
          const decrease = vertical ? 'ArrowUp' : 'ArrowLeft';
          const increase = vertical ? 'ArrowDown' : 'ArrowRight';
          if (event.key !== decrease && event.key !== increase) return;
          event.preventDefault();
          setSize((value) => clamp(value + (event.key === increase ? 2 : -2)));
        }}
      />}
      <div className="workspace-split-second">{second}</div>
    </div>
  );
}
