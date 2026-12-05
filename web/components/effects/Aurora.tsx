'use client';

import { CSSProperties } from 'react';
import { useRichEffects } from './useRichEffects';

interface AuroraProps {
  colorStops?: string[];
  speed?: number;
  blend?: number;
  brightness?: number;
  className?: string;
  style?: CSSProperties;
}

export function Aurora({
  colorStops = ['#3b82f6', '#06b6d4', '#8b5cf6'],
  speed = 1,
  blend = 0.5,
  brightness = 0.4,
  className,
  style,
}: AuroraProps) {
  const enabled = useRichEffects();
  const dur = 8 / speed;

  // Skip the continuous animation on phones / low-core / reduced-motion devices.
  if (!enabled) return null;

  return (
    <div
      className={className}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        ...style,
      }}
    >
      {colorStops.map((color, i) => {
        const delay = -(i * dur) / colorStops.length;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              inset: '-50%',
              background: `radial-gradient(ellipse 60% 40% at 50% 50%, ${color}, transparent 70%)`,
              opacity: brightness,
              mixBlendMode: i === 0 ? 'normal' : 'screen',
              animation: `aurora-drift-${i} ${dur}s ease-in-out ${delay}s infinite alternate`,
              filter: `blur(${60 * blend}px)`,
            }}
          />
        );
      })}
      <style>{`
        ${colorStops.map((_, i) => `
          @keyframes aurora-drift-${i} {
            0% { transform: translate(${-20 + i * 10}%, ${-15 + i * 5}%) rotate(${i * 30}deg) scale(1); }
            33% { transform: translate(${15 - i * 8}%, ${10 + i * 3}%) rotate(${120 + i * 30}deg) scale(1.1); }
            66% { transform: translate(${-10 + i * 5}%, ${-20 + i * 8}%) rotate(${240 + i * 30}deg) scale(0.95); }
            100% { transform: translate(${20 - i * 12}%, ${15 - i * 5}%) rotate(${360 + i * 30}deg) scale(1.05); }
          }
        `).join('')}
      `}</style>
    </div>
  );
}
