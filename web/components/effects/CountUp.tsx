'use client';

import { useEffect, useRef, useState } from 'react';
import { useInView, useMotionValue, useSpring } from 'motion/react';

interface CountUpProps {
  to: number;
  from?: number;
  duration?: number;
  delay?: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  separator?: string;
  className?: string;
  onEnd?: () => void;
}

export function CountUp({
  to,
  from = 0,
  duration = 2,
  delay = 0,
  prefix = '',
  suffix = '',
  decimals = 0,
  separator = ',',
  className,
  onEnd,
}: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '-50px' });
  const [started, setStarted] = useState(false);

  const motionValue = useMotionValue(from);
  const springValue = useSpring(motionValue, {
    damping: 60,
    stiffness: 100 * (2 / Math.max(duration, 0.5)),
  });

  useEffect(() => {
    if (!inView) return;
    const timer = setTimeout(() => {
      setStarted(true);
      motionValue.set(to);
    }, delay * 1000);
    return () => clearTimeout(timer);
  }, [inView, to, delay, motionValue]);

  useEffect(() => {
    if (!started) return;
    const unsubscribe = springValue.on('change', (latest) => {
      if (!ref.current) return;
      const formatted = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(latest);
      ref.current.textContent = prefix + (separator ? formatted : formatted.replace(/,/g, '')) + suffix;
    });

    const completionTimer = setTimeout(() => {
      onEnd?.();
    }, duration * 1000 + 200);

    return () => {
      unsubscribe();
      clearTimeout(completionTimer);
    };
  }, [started, springValue, prefix, suffix, decimals, separator, duration, onEnd]);

  return (
    <span ref={ref} className={className}>
      {prefix}{from}{suffix}
    </span>
  );
}
