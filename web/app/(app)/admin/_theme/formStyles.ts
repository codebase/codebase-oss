/**
 * Admin-scoped Mantine form styles — DESIGN.md Base theme (dark).
 *
 * Spread these onto every TextInput / NumberInput / Select / Textarea / Switch
 * so that every admin form control inherits the same glassmorphic
 * dark-blue-black surface instead of Mantine's default light grey.
 */
import { tokens } from './tokens';

const inputBaseStyles = {
  backgroundColor: tokens.input,
  borderColor: tokens.border,
  color: tokens.foreground,
  fontFamily: tokens.fontSans,
  fontSize: 14,
};

const inputFocusStyles = {
  borderColor: tokens.primaryRing,
  boxShadow: `0 0 0 1px ${tokens.primaryRing}`,
};

export const textInputStyles = {
  label: { color: tokens.foreground, fontWeight: 500, fontSize: 13, marginBottom: 4 },
  description: { color: tokens.mutedForeground, fontSize: 12 },
  error: { color: 'hsl(0 84% 60%)', fontSize: 12 },
  input: {
    ...inputBaseStyles,
    '&:focus': inputFocusStyles,
    '&::placeholder': { color: tokens.mutedForeground },
  },
  wrapper: {},
} as const;

export const numberInputStyles = textInputStyles;

export const textareaStyles = {
  ...textInputStyles,
  input: {
    ...textInputStyles.input,
    fontFamily: tokens.fontMono,
    fontSize: 12,
    lineHeight: 1.5,
  },
} as const;

export const selectStyles = {
  label: textInputStyles.label,
  description: textInputStyles.description,
  input: {
    ...inputBaseStyles,
    '&:focus': inputFocusStyles,
  },
  dropdown: {
    backgroundColor: tokens.backgroundRaised,
    borderColor: tokens.border,
    color: tokens.foreground,
  },
  option: {
    color: tokens.foreground,
    '&[data-selected]': {
      backgroundColor: tokens.primarySoft,
      color: tokens.primary,
    },
    '&[data-hovered]': {
      backgroundColor: 'rgba(255,255,255,0.04)',
    },
  },
} as const;

export const switchStyles = {
  label: { color: tokens.foreground, fontWeight: 500, fontSize: 13 },
  description: { color: tokens.mutedForeground, fontSize: 12 },
  track: {
    backgroundColor: tokens.border,
    borderColor: tokens.border,
  },
  thumb: {
    borderColor: tokens.border,
  },
} as const;

export const checkboxStyles = {
  label: { color: tokens.foreground, fontSize: 13 },
  input: {
    backgroundColor: tokens.input,
    borderColor: tokens.border,
    '&:checked': {
      backgroundColor: tokens.primary,
      borderColor: tokens.primary,
    },
  },
} as const;

export const cardSurfaceStyle: React.CSSProperties = {
  backgroundColor: tokens.backgroundRaised,
  borderColor: tokens.borderSubtle,
  color: tokens.foreground,
};

export const panelSurfaceStyle: React.CSSProperties = {
  backgroundColor: tokens.backgroundOverlay,
  border: `1px solid ${tokens.borderSubtle}`,
  borderRadius: tokens.radius.md,
};
