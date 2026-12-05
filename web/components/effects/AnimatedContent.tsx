'use client';

import { useRef, useEffect, useState, ReactNode, CSSProperties } from 'react';
import { motion, useReducedMotion } from 'motion/react';

interface AnimatedContentProps {
  children: ReactNode;
  direction?: 'up' | 'down' | 'left' | 'right';
  distance?: number;
  delay?: number;
  duration?: number;
  threshold?: number;
  once?: boolean;
  className?: string;
  style?: CSSProperties;
  blur?: boolean;
  scale?: number;
}

export function AnimatedContent({
  children,
  direction = 'up',
  distance = 30,
  delay = 0,
  duration = 0.6,
  threshold = 0.1,
  once = true,
  className,
  style,
  blur = false,
  scale = 1,
}: AnimatedContentProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!ref.current) return;
    // Use the nearest scroll container as root so IntersectionObserver
    // fires correctly inside overflow:auto containers like AppLayout's main.
    const scrollRoot = ref.current.closest('.app-scroll-root') as Element | null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          setInView(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setInView(false);
        }
      },
      { threshold, root: scrollRoot }
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [threshold, once]);

  const offsets = {
    up: { x: 0, y: distance },
    down: { x: 0, y: -distance },
    left: { x: distance, y: 0 },
    right: { x: -distance, y: 0 },
  };

  const initial = {
    opacity: 0,
    x: offsets[direction].x,
    y: offsets[direction].y,
    scale,
    ...(blur ? { filter: 'blur(8px)' } : {}),
  };

  const animate = {
    opacity: 1,
    x: 0,
    y: 0,
    scale: 1,
    ...(blur ? { filter: 'blur(0px)' } : {}),
  };

  // Reveal is decoration: someone who asked for less motion gets the content
  // at once. The server render can't know the preference, so globals.css also
  // forces [data-animated-content] visible under prefers-reduced-motion.
  return (
    <motion.div
      ref={ref}
      data-animated-content
      className={className}
      style={{ ...style, willChange: 'transform, opacity' }}
      initial={initial}
      animate={reduceMotion || inView ? animate : initial}
      transition={reduceMotion ? { duration: 0 } : { duration, delay, ease: [0.25, 0.1, 0.25, 1] }}
    >
      {children}
    </motion.div>
  );
}
