'use client';

import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ElementType,
  type ReactNode,
} from 'react';
import './TextType.css';

/**
 * Typewriter that cycles a list of strings.
 *
 * Ported from React Bits, with two deliberate changes. The original drives the
 * cursor blink with gsap; gsap is not a dependency here (the effects in this
 * folder use motion/react) and a blink is a three-line CSS animation, so the
 * dependency is not worth carrying for it. And it animates unconditionally —
 * this one holds still under prefers-reduced-motion, since an endlessly
 * retyping string is exactly the kind of motion that rule exists for.
 */

interface TextTypeProps {
  text: string | string[];
  as?: ElementType;
  typingSpeed?: number;
  initialDelay?: number;
  pauseDuration?: number;
  deletingSpeed?: number;
  loop?: boolean;
  className?: string;
  showCursor?: boolean;
  hideCursorWhileTyping?: boolean;
  cursorCharacter?: ReactNode;
  cursorClassName?: string;
  /** Seconds per blink cycle. */
  cursorBlinkDuration?: number;
  textColors?: string[];
  variableSpeed?: { min: number; max: number };
  onSentenceComplete?: (sentence: string, index: number) => void;
  startOnVisible?: boolean;
  reverseMode?: boolean;
  /** Pause and hold the current text — e.g. once the user starts typing. */
  paused?: boolean;
}

export function TextType({
  text,
  as: Component = 'div',
  typingSpeed = 50,
  initialDelay = 0,
  pauseDuration = 2000,
  deletingSpeed = 30,
  loop = true,
  className = '',
  showCursor = true,
  hideCursorWhileTyping = false,
  cursorCharacter = '|',
  cursorClassName = '',
  cursorBlinkDuration = 0.5,
  textColors = [],
  variableSpeed,
  onSentenceComplete,
  startOnVisible = false,
  reverseMode = false,
  paused = false,
  ...props
}: TextTypeProps & React.HTMLAttributes<HTMLElement>) {
  const textArray = useMemo(() => (Array.isArray(text) ? text : [text]), [text]);

  const [displayedText, setDisplayedText] = useState('');
  const [currentCharIndex, setCurrentCharIndex] = useState(0);
  const [isDeleting, setIsDeleting] = useState(false);
  const [currentTextIndex, setCurrentTextIndex] = useState(0);
  const [isVisible, setIsVisible] = useState(!startOnVisible);
  const [reducedMotion, setReducedMotion] = useState(false);
  const containerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!startOnVisible || !containerRef.current) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setIsVisible(true);
        });
      },
      { threshold: 0.1 },
    );
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [startOnVisible]);

  const getRandomSpeed = useCallback(() => {
    if (!variableSpeed) return typingSpeed;
    return Math.random() * (variableSpeed.max - variableSpeed.min) + variableSpeed.min;
  }, [variableSpeed, typingSpeed]);

  useEffect(() => {
    if (!isVisible || paused || reducedMotion) return undefined;

    const currentText = textArray[currentTextIndex] ?? '';
    const processedText = reverseMode
      ? currentText.split('').reverse().join('')
      : currentText;

    let timeout: ReturnType<typeof setTimeout>;

    const step = () => {
      if (isDeleting) {
        if (displayedText === '') {
          setIsDeleting(false);
          if (currentTextIndex === textArray.length - 1 && !loop) return;
          onSentenceComplete?.(currentText, currentTextIndex);
          setCurrentTextIndex((prev) => (prev + 1) % textArray.length);
          setCurrentCharIndex(0);
          return;
        }
        timeout = setTimeout(() => {
          setDisplayedText((prev) => prev.slice(0, -1));
        }, deletingSpeed);
        return;
      }

      if (currentCharIndex < processedText.length) {
        timeout = setTimeout(() => {
          setDisplayedText((prev) => prev + processedText[currentCharIndex]);
          setCurrentCharIndex((prev) => prev + 1);
        }, variableSpeed ? getRandomSpeed() : typingSpeed);
        return;
      }

      if (textArray.length > 1 || loop) {
        if (!loop && currentTextIndex === textArray.length - 1) return;
        timeout = setTimeout(() => setIsDeleting(true), pauseDuration);
      }
    };

    if (currentCharIndex === 0 && !isDeleting && displayedText === '') {
      timeout = setTimeout(step, initialDelay);
    } else {
      step();
    }

    return () => clearTimeout(timeout);
  }, [
    currentCharIndex,
    displayedText,
    isDeleting,
    currentTextIndex,
    textArray,
    typingSpeed,
    deletingSpeed,
    pauseDuration,
    initialDelay,
    loop,
    isVisible,
    paused,
    reducedMotion,
    reverseMode,
    variableSpeed,
    getRandomSpeed,
    onSentenceComplete,
  ]);

  // Holding still still needs to say something, so show the first string whole.
  const visibleText = reducedMotion ? (textArray[0] ?? '') : displayedText;
  const activeText = textArray[currentTextIndex] ?? '';
  const hideCursor =
    hideCursorWhileTyping && (currentCharIndex < activeText.length || isDeleting);
  const color = textColors.length
    ? textColors[currentTextIndex % textColors.length]
    : undefined;

  return createElement(
    Component,
    { ref: containerRef, className: `text-type ${className}`.trim(), ...props },
    <span className="text-type__content" style={color ? { color } : undefined}>
      {visibleText}
    </span>,
    showCursor && !reducedMotion ? (
      <span
        className={`text-type__cursor ${cursorClassName}${hideCursor ? ' text-type__cursor--hidden' : ''}`}
        style={{ animationDuration: `${cursorBlinkDuration * 2}s` }}
      >
        {cursorCharacter}
      </span>
    ) : null,
  );
}

export default TextType;
