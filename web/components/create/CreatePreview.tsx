import type { CSSProperties, ReactNode } from 'react';
import type { CreateLook, CreateStartingPointId } from '@/lib/createDraft';
import './createPreview.css';

/**
 * Wireframe preview for the option panels: the layout a starting point
 * produces, drawn in the swatches of the selected look.
 *
 * Deliberately abstract — bars and blocks, never numbers or copy. A mock
 * screenshot with invented figures would misrepresent what the draft returns,
 * which is exactly the problem the old starter thumbnails had.
 */

const BODIES: Record<CreateStartingPointId, ReactNode> = {
  blank: (
    <span className="cp-blank">
      <i className="cp-caret" />
    </span>
  ),

  'web-app': (
    <>
      <span className="cp-rail">
        <i />
        <i />
        <i />
      </span>
      <span className="cp-main">
        <i className="cp-bar cp-accent cp-w45" />
        <i className="cp-block" />
        <span className="cp-duo">
          <i />
          <i />
        </span>
      </span>
    </>
  ),

  'base-app': (
    <span className="cp-phone">
      <i className="cp-pill" />
      <i className="cp-card" />
      <i className="cp-card" />
    </span>
  ),

  game: (
    <span className="cp-canvas">
      <span className="cp-hud">
        <i className="cp-w25" />
        <i className="cp-accent cp-w15" />
      </span>
      <i className="cp-sprite" />
      <i className="cp-ground" />
    </span>
  ),

  dashboard: (
    <span className="cp-main">
      <span className="cp-stats">
        <i />
        <i />
        <i />
      </span>
      <span className="cp-chart">
        <i className="cp-trend" />
      </span>
    </span>
  ),

  store: (
    <span className="cp-main">
      <span className="cp-shelf">
        <i />
        <i />
        <i />
      </span>
      <i className="cp-bar cp-accent cp-w30" />
    </span>
  ),
};

interface CreatePreviewProps {
  shape: CreateStartingPointId;
  look: CreateLook;
}

export function CreatePreview({ shape, look }: CreatePreviewProps) {
  const [neutral, primary, accent] = look.swatches;

  return (
    <span
      className="cp"
      data-shape={shape}
      aria-hidden="true"
      style={
        {
          '--cp-neutral': neutral,
          '--cp-primary': primary,
          '--cp-accent': accent,
        } as CSSProperties
      }
    >
      <span className="cp-chrome">
        <i />
        <i />
        <i />
      </span>
      <span className="cp-body">{BODIES[shape]}</span>
    </span>
  );
}
