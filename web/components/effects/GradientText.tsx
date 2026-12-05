'use client';

import { useCallback, useRef, CSSProperties, ReactNode } from 'react';

interface GradientTextProps {
  children: ReactNode;
  colors?: string[];
  animationSpeed?: number;
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function GradientText({
  children,
  colors = ['#3b82f6', '#06b6d4', '#8b5cf6', '#3b82f6'],
  animationSpeed = 4,
  animate = true,
  className,
  style,
}: GradientTextProps) {
  const spanRef = useRef<HTMLSpanElement>(null);

  const handleMouseEnter = useCallback(() => {
    if (!animate) return;
    if (spanRef.current) spanRef.current.style.animationPlayState = 'paused';
  }, [animate]);
  const handleMouseLeave = useCallback(() => {
    if (!animate) return;
    if (spanRef.current) spanRef.current.style.animationPlayState = 'running';
  }, [animate]);

  const gradientStr = colors.join(', ');

  return (
    <span
      ref={spanRef}
      className={`gradient-text-animated ${className || ''}`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      style={{
        '--gt-gradient': `linear-gradient(90deg, ${gradientStr})`,
        '--gt-duration': `${animationSpeed}s`,
        ...(animate ? null : { animation: 'none', backgroundPosition: '50% 0' }),
        ...style,
      } as CSSProperties}
    >
      {children}
    </span>
  );
}
