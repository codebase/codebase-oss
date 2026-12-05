# Tech Innovation

Bold electric blue. Reads as energetic, modern, technical. Good for SaaS startups, AI/ML tools, dev infrastructure.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#1e1e1e` | Dark gray — primary background (dark mode default) |
| `--accent` | `#0066ff` | Electric blue — primary CTA, links, focus rings |
| `--accent-soft` | `#00ffff` | Neon cyan — secondary accent, glows |
| `--surface` | `#ffffff` | White — alternate light background |

Works best in **dark mode** with `--bg` as the canvas and `--accent` as the only color highlight. Reserve `--accent-soft` (cyan) for hover states and underlines — using both blue and cyan as solid blocks creates noise.

## Typography

- **Headings**: `Geist` (700) — Vercel's modern technical sans
- **Body**: `Geist` (400/500) — same family for cohesion
- **Code**: `Geist Mono` for any inline tech

Alternative: `JetBrains Mono` for headlines if going full developer aesthetic.

## Tailwind snippet

```ts
extend: {
  colors: {
    'tech': {
      bg: '#1e1e1e',
      accent: '#0066ff',
      'accent-soft': '#00ffff',
      surface: '#ffffff',
    },
  },
  fontFamily: {
    sans: ['Geist', 'system-ui', 'sans-serif'],
    mono: ['Geist Mono', 'JetBrains Mono', 'monospace'],
  },
}
```

## CSS variables (vanilla)

```css
:root {
  --bg: #1e1e1e;
  --accent: #0066ff;
  --accent-soft: #00ffff;
  --surface: #ffffff;
  --text-on-dark: #ffffff;
}
body { background: var(--bg); color: var(--text-on-dark); font-family: Geist, system-ui, sans-serif; }
```
