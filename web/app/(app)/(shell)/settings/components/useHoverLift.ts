import { useCallback } from 'react';
import { pricingTokens } from './tokens';

type Variant = 'default' | 'highlighted' | 'danger';

export function useHoverLift(isDark: boolean, variant: Variant = 'default', disabled = false) {
  const tokens = pricingTokens(isDark);

  const restBorder =
    variant === 'highlighted'
      ? tokens.cardBorderHighlighted
      : variant === 'danger'
        ? tokens.cardBorderDanger
        : tokens.cardBorder;

  const hoverBorder =
    variant === 'highlighted'
      ? tokens.cardBorderHoverHighlighted
      : variant === 'danger'
        ? tokens.cardBorderDanger
        : tokens.cardBorderHover;

  const onMouseEnter = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (disabled) return;
      e.currentTarget.style.transform = 'translateY(-4px)';
      e.currentTarget.style.borderColor = hoverBorder;
    },
    [disabled, hoverBorder],
  );

  const onMouseLeave = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (disabled) return;
      e.currentTarget.style.transform = 'translateY(0)';
      e.currentTarget.style.borderColor = restBorder;
    },
    [disabled, restBorder],
  );

  return { onMouseEnter, onMouseLeave, restBorder, hoverBorder };
}
