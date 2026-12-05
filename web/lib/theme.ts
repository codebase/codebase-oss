import { createTheme } from '@mantine/core';

/**
 * Centralized Mantine theme.
 *
 * Glass tokens are provided via CSS custom properties in globals.css
 * (--glass-*) which automatically switch with [data-mantine-color-scheme].
 * Component defaults reference those variables via static styles objects.
 */

// Password managers (1Password, LastPass, Bitwarden, Dashlane) heuristically
// tag any lone text input as a credential field and overlay their icon — which
// is wrong for our search/combobox pickers (e.g. the model picker). These
// attributes opt every picker out app-wide. NOT applied to TextInput/
// PasswordInput so real login fields keep autofill.
const NO_PASSWORD_MANAGER = {
  autoComplete: 'off',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as Record<string, string>;

// Default surface for plain Paper/Card. Mantine's opaque gray reads as a flat
// slab against our dark, ambient backgrounds; a translucent glass surface lets
// the backdrop breathe through. Components that set their own background
// (CatalogCard, modals, dropdowns) override this and are unaffected.
const SURFACE_BG = 'light-dark(rgba(255,255,255,0.85), rgba(20,22,31,0.62))';

export const theme = createTheme({
  primaryColor: 'blue',
  defaultRadius: 'md',
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  headings: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    fontWeight: '700',
  },
  other: {
    headerHeight: 42,
    footerHeight: 40,
  },
  components: {
    // Global tooltip styling — Mantine's default reads too light on our
    // dark surfaces. Swap with the active color scheme via the CSS
    // `light-dark()` function (Mantine sets `color-scheme` on <html>, so
    // this resolves automatically). Keeps every Tooltip in the app
    // legible in both themes without per-call overrides.
    // Using the plain-object form instead of Tooltip.extend(). The
    // .extend() helper calls into Mantine's exported Tooltip at module
    // evaluation time, which hits a Turbopack RSC import ordering bug
    // (Next 15.5.4 + Mantine 7.17) that 500s the app on server render.
    // The two forms are equivalent — createTheme applies both identically.
    Tooltip: {
      defaultProps: {
        withArrow: true,
        arrowSize: 6,
        offset: 6,
        transitionProps: { duration: 150 },
      },
      styles: {
        tooltip: {
          backgroundColor: 'light-dark(rgba(18,18,22,0.96), rgba(10,12,20,0.98))',
          color: 'light-dark(#f4f4f5, #e5e5e5)',
          border: 'light-dark(1px solid rgba(255,255,255,0.05), 1px solid rgba(255,255,255,0.08))',
          boxShadow: 'light-dark(0 8px 24px rgba(0,0,0,0.25), 0 8px 32px rgba(0,0,0,0.5))',
          backdropFilter: 'blur(12px)',
          fontSize: 12,
          lineHeight: 1.5,
          padding: '8px 12px',
          maxWidth: 320,
          fontWeight: 500,
        },
        arrow: {
          backgroundColor: 'light-dark(rgba(18,18,22,0.96), rgba(10,12,20,0.98))',
          border: 'light-dark(1px solid rgba(255,255,255,0.05), 1px solid rgba(255,255,255,0.08))',
        },
      },
    },

    // Stop password managers overlaying their icon on search/combobox pickers.
    Select: { defaultProps: NO_PASSWORD_MANAGER },
    Autocomplete: { defaultProps: NO_PASSWORD_MANAGER },
    MultiSelect: { defaultProps: NO_PASSWORD_MANAGER },
    TagsInput: { defaultProps: NO_PASSWORD_MANAGER },

    // Refined default surface — translucent glass instead of flat gray.
    Paper: {
      styles: {
        root: {
          backgroundColor: SURFACE_BG,
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
        },
      },
    },
    Card: {
      styles: {
        root: {
          backgroundColor: SURFACE_BG,
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
        },
      },
    },
  },
});

// Glass tokens for programmatic access
export const glass = {
  dark: {
    surface: 'rgba(255,255,255,0.02)',
    surfaceElevated: 'rgba(255,255,255,0.04)',
    border: 'rgba(255,255,255,0.07)',
    borderStrong: 'rgba(255,255,255,0.12)',
    text: '#e5e5e5',
    textMuted: '#888',
    shadow: '0 8px 32px rgba(0,0,0,0.3)',
    shadowElevated: '0 16px 48px rgba(0,0,0,0.4)',
    inputBg: 'rgba(255,255,255,0.04)',
    inputBorder: 'rgba(255,255,255,0.08)',
    modalBg: 'rgba(10, 10, 18, 0.92)',
    dropdownBg: 'rgba(15, 17, 26, 0.97)',
  },
  light: {
    surface: 'rgba(0,0,0,0.015)',
    surfaceElevated: 'rgba(0,0,0,0.03)',
    border: 'rgba(0,0,0,0.12)',
    borderStrong: 'rgba(0,0,0,0.18)',
    text: '#111118',
    textMuted: '#6b7280',
    shadow: '0 8px 32px rgba(0,0,0,0.06)',
    shadowElevated: '0 16px 48px rgba(0,0,0,0.1)',
    inputBg: 'rgba(0,0,0,0.03)',
    inputBorder: 'rgba(0,0,0,0.12)',
    modalBg: 'rgba(255, 255, 255, 0.95)',
    dropdownBg: 'rgba(255, 255, 255, 0.98)',
  },
};
