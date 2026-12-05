/**
 * Admin design-system tokens — dark mode, aligned to DESIGN.md (Base theme).
 *
 * HSL values from DESIGN.md:
 *   --background: 240 10% 3.9%
 *   --card:       240 10% 6.5%
 *   --primary:    217 91% 60%
 *   --secondary/muted/accent: 240 3.7% 15.9%
 *   --border/input: 240 3.7% 15.9%
 *   --ring: 217 91% 60%
 *   --foreground: 0 0% 98%
 *   --muted-foreground: 240 5% 64.9%
 *
 * We keep a subtle glassmorphic overlay by layering rgba(255,255,255,0.02..0.06)
 * on top of --background for panel surfaces, matching the existing admin look.
 */
export const tokens = {
  background: 'hsl(240 10% 3.9%)',
  backgroundRaised: 'hsl(240 10% 6.5%)',     // cards
  backgroundOverlay: 'rgba(255,255,255,0.03)', // glass layer on top of bg
  sidebar: 'rgba(255,255,255,0.02)',
  foreground: 'hsl(0 0% 98%)',
  mutedForeground: 'hsl(240 5% 64.9%)',
  primary: 'hsl(217 91% 60%)',
  primarySoft: 'rgba(59,130,246,0.08)',       // 60% → rgb(59,130,246)
  primaryRing: 'rgba(59,130,246,0.4)',
  border: 'hsl(240 3.7% 15.9%)',
  borderSubtle: 'rgba(255,255,255,0.06)',
  input: 'hsl(240 3.7% 15.9%)',
  destructive: 'hsl(0 62.8% 30.6%)',
  fontSans: "'Inter', ui-sans-serif, system-ui, sans-serif",
  fontMono: "'JetBrains Mono', 'SF Mono', Monaco, monospace",
  radius: {
    sm: 6,
    md: 8,
    lg: 10,
    xl: 14,
  },
} as const;
