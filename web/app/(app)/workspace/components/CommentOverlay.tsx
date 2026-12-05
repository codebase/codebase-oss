'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { IconCheck, IconX, IconTrash } from '@tabler/icons-react';
import type { PreviewComment } from '../hooks/useComments';

interface CommentOverlayProps {
  active: boolean;
  comments: PreviewComment[];
  onAdd: (xPct: number, yPct: number, text: string) => void;
  onUpdate: (id: string, text: string) => void;
  onDelete: (id: string) => void;
  onResolve: (id: string) => void;
  isDark?: boolean;
}

export function CommentOverlay({
  active,
  comments,
  onAdd,
  onUpdate,
  onDelete,
  onResolve,
  isDark: _isDark = true,
}: CommentOverlayProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [pendingPin, setPendingPin] = useState<{ xPct: number; yPct: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  // Focus input when editing or placing a new pin
  useEffect(() => {
    if ((editingId || pendingPin) && inputRef.current) {
      inputRef.current.focus();
    }
  }, [editingId, pendingPin]);

  const handleOverlayClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!active) return;
    // Don't place a pin if clicking an existing pin or the input
    if ((e.target as HTMLElement).closest('.comment-pin, .comment-popover')) return;

    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return;
    const xPct = ((e.clientX - rect.left) / rect.width) * 100;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100;

    setPendingPin({ xPct, yPct });
    setDraftText('');
    setEditingId(null);
  }, [active]);

  const handlePinClick = useCallback((id: string) => {
    setEditingId(id);
    setDraftText('');
    setPendingPin(null);
  }, []);

  const handleCommit = useCallback(() => {
    const trimmed = draftText.trim();
    if (pendingPin && trimmed) {
      onAdd(pendingPin.xPct, pendingPin.yPct, trimmed);
      setPendingPin(null);
    } else if (editingId && trimmed) {
      onUpdate(editingId, trimmed);
      setEditingId(null);
    }
    setDraftText('');
  }, [draftText, pendingPin, editingId, onAdd, onUpdate]);

  const handleCancel = useCallback(() => {
    setPendingPin(null);
    setEditingId(null);
    setDraftText('');
  }, []);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); handleCommit(); }
    else if (e.key === 'Escape') { e.preventDefault(); handleCancel(); }
  }, [handleCommit, handleCancel]);

  if (!active && comments.length === 0) return null;

  const visibleComments = comments;

  return (
    <div
      ref={overlayRef}
      className="comment-overlay"
      onClick={handleOverlayClick}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: active ? 20 : -1,
        pointerEvents: active ? 'auto' : 'none',
        cursor: active ? 'crosshair' : undefined,
      }}
    >
      {/* Existing pins */}
      {visibleComments.map((c, i) => (
        <div
          key={c.id}
          className="comment-pin"
          style={{
            position: 'absolute',
            left: `${c.xPct}%`,
            top: `${c.yPct}%`,
            transform: 'translate(-50%, -50%)',
            zIndex: editingId === c.id ? 25 : 21,
          }}
        >
          <button
            type="button"
            className={`comment-pin-circle${c.resolved ? ' comment-pin--resolved' : ''}`}
            onClick={(e) => { e.stopPropagation(); handlePinClick(c.id); }}
            aria-label={`Comment ${i + 1}`}
          >
            {i + 1}
          </button>

          {/* Popover for editing */}
          {editingId === c.id && (
            <div className="comment-popover" onClick={(e) => e.stopPropagation()}>
              <div className="comment-thread">
                <div className="comment-thread-item">{c.text}</div>
                {(c.replies || []).map((reply) => (
                  <div key={reply.id} className="comment-thread-reply">
                    <span>{reply.author}: </span>{reply.text}
                  </div>
                ))}
              </div>
              <input
                ref={inputRef}
                type="text"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Reply..."
                className="comment-input"
                autoComplete="off"
                data-lpignore="true"
                data-1p-ignore="true"
                data-form-type="other"
                data-bwignore="true"
              />
              <div className="comment-actions">
                <button type="button" className="comment-action-btn" onClick={handleCommit} aria-label="Save">
                  <IconCheck size={14} />
                </button>
                <button type="button" className="comment-action-btn" onClick={() => onResolve(c.id)} aria-label="Resolve">
                  <IconCheck size={14} style={{ color: c.resolved ? '#22c55e' : undefined }} />
                </button>
                <button type="button" className="comment-action-btn comment-action-btn--danger" onClick={() => { onDelete(c.id); setEditingId(null); }} aria-label="Delete">
                  <IconTrash size={14} />
                </button>
                <button type="button" className="comment-action-btn" onClick={handleCancel} aria-label="Cancel">
                  <IconX size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      ))}

      {/* Pending new pin */}
      {pendingPin && (
        <div
          className="comment-pin"
          style={{
            position: 'absolute',
            left: `${pendingPin.xPct}%`,
            top: `${pendingPin.yPct}%`,
            transform: 'translate(-50%, -50%)',
            zIndex: 25,
          }}
        >
          <div className="comment-pin-circle comment-pin--new">+</div>
          <div className="comment-popover" onClick={(e) => e.stopPropagation()}>
            <input
              ref={inputRef}
              type="text"
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Add a comment..."
              className="comment-input"
              autoFocus
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              data-form-type="other"
              data-bwignore="true"
            />
            <div className="comment-actions">
              <button type="button" className="comment-action-btn" onClick={handleCommit} disabled={!draftText.trim()} aria-label="Save">
                <IconCheck size={14} />
              </button>
              <button type="button" className="comment-action-btn" onClick={handleCancel} aria-label="Cancel">
                <IconX size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
