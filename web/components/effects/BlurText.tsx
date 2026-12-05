'use client';

import { useRef, useEffect, useState, useMemo, CSSProperties } from 'react';
import { motion } from 'motion/react';

interface BlurTextProps {
  text: string;
  delay?: number;
  className?: string;
  style?: CSSProperties;
  animateBy?: 'words' | 'letters';
  direction?: 'top' | 'bottom';
  threshold?: number;
  animationFrom?: Record<string, string | number>;
  animationTo?: Record<string, string | number>[];
  easing?: (t: number) => number;
  onAnimationComplete?: () => void;
}

export function BlurText({
  text,
  delay = 50,
  className,
  style,
  animateBy = 'words',
  direction = 'top',
  threshold = 0.1,
  animationFrom,
  animationTo,
  onAnimationComplete,
}: BlurTextProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const completedCount = useRef(0);

  const defaultFrom = useMemo(
    () => ({
      filter: 'blur(10px)',
      opacity: 0,
      y: direction === 'top' ? -20 : 20,
    }),
    [direction]
  );

  const defaultTo = useMemo(
    () => [
      { filter: 'blur(0px)', opacity: 1, y: 0 },
    ],
    []
  );

  const fromState = animationFrom || defaultFrom;
  const toStates = animationTo || defaultTo;

  useEffect(() => {
    if (!ref.current) return;
    const scrollRoot = ref.current.closest('.app-scroll-root') as Element | null;
    const observer = new IntersectionObserver(
      (entries) => { if (entries[0]?.isIntersecting) setInView(true); },
      { threshold, root: scrollRoot }
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [threshold]);

  const segments = animateBy === 'words' ? text.split(' ') : text.split('');

  return (
    <div
      ref={ref}
      className={className}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: animateBy === 'words' ? '0.4em' : 0,
        ...style,
      }}
    >
      {segments.map((segment, i) => (
        <motion.span
          key={`${segment}-${i}`}
          initial={fromState}
          animate={inView ? toStates[toStates.length - 1] : fromState}
          transition={{
            delay: (i * delay) / 1000,
            duration: 0.5,
            ease: 'easeOut',
          }}
          onAnimationComplete={() => {
            completedCount.current++;
            if (completedCount.current === segments.length && onAnimationComplete) {
              onAnimationComplete();
            }
          }}
          style={{ display: 'inline-block', willChange: 'transform, filter, opacity' }}
        >
          {segment}
          {animateBy === 'letters' && segment === ' ' ? '\u00A0' : ''}
        </motion.span>
      ))}
    </div>
  );
}
