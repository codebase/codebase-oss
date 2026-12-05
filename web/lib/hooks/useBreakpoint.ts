'use client';

import { useMediaQuery } from '@mantine/hooks';
import { useViewOverride, type ViewOverride } from '@/components/providers/ViewOverrideProvider';

export type Breakpoint = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface BreakpointState {
  bp: Breakpoint | undefined;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isTouchLikely: boolean;

  rawBp: Breakpoint | undefined;
  rawIsMobile: boolean;
  rawIsTablet: boolean;
  rawIsDesktop: boolean;

  viewOverride: ViewOverride;
  setViewOverride: (v: ViewOverride) => void;
}

const SM = '(min-width: 48em)';
const MD = '(min-width: 62em)';
const LG = '(min-width: 75em)';
const XL = '(min-width: 88em)';
const TOUCH = '(pointer: coarse), (hover: none)';

export function useBreakpoint(): BreakpointState {
  const atLeastSm = useMediaQuery(SM);
  const atLeastMd = useMediaQuery(MD);
  const atLeastLg = useMediaQuery(LG);
  const atLeastXl = useMediaQuery(XL);
  const touchLikely = useMediaQuery(TOUCH) ?? false;

  const { viewOverride, setViewOverride } = useViewOverride();

  const hydrated = atLeastSm !== undefined;

  const rawBp: Breakpoint | undefined = !hydrated
    ? undefined
    : atLeastXl
      ? 'xl'
      : atLeastLg
        ? 'lg'
        : atLeastMd
          ? 'md'
          : atLeastSm
            ? 'sm'
            : 'xs';

  const rawIsMobile = hydrated && !atLeastSm;
  const rawIsTablet = hydrated && !!atLeastSm && !atLeastLg;
  const rawIsDesktop = hydrated && !!atLeastLg;

  const overridden = viewOverride === 'desktop';

  const isMobile = overridden ? false : rawIsMobile;
  const isTablet = overridden ? false : rawIsTablet;
  const isDesktop = overridden ? true : rawIsDesktop;

  const bp: Breakpoint | undefined = overridden
    ? rawIsDesktop
      ? rawBp
      : 'lg'
    : rawBp;

  return {
    bp,
    isMobile,
    isTablet,
    isDesktop,
    isTouchLikely: touchLikely,
    rawBp,
    rawIsMobile,
    rawIsTablet,
    rawIsDesktop,
    viewOverride,
    setViewOverride,
  };
}
