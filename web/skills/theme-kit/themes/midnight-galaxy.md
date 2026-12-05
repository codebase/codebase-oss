# Midnight Galaxy

Cosmic deep purple. Reads as dramatic, premium, mystical. Good for gaming, entertainment, nightlife, luxury, creative agencies.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#2b1e3e` | Deep purple — primary background (dark theme) |
| `--accent` | `#4a4e8f` | Cosmic blue — primary CTA, mid-tone surface |
| `--accent-soft` | `#a490c2` | Lavender — secondary accent, hover |
| `--surface` | `#e6e6fa` | Pale lavender — light surfaces, text on dark |

Best as a **dark-first** theme. Use gradient meshes (`--bg → --accent`) for hero backgrounds; works particularly well with subtle grain overlay (`background-image: url(noise.svg)` at 5% opacity).

## Typography

- **Headings**: `Syne` (700/800) — bold geometric with cosmic energy
- **Body**: `Inter` (400/500) — neutral grounding contrast

## Tailwind snippet

```ts
extend: {
  colors: {
    'galaxy': {
      bg: '#2b1e3e',
      accent: '#4a4e8f',
      'accent-soft': '#a490c2',
      surface: '#e6e6fa',
    },
  },
  fontFamily: {
    display: ['Syne', 'system-ui', 'sans-serif'],
    sans: ['Inter', 'system-ui', 'sans-serif'],
  },
}
```

## CSS variables

```css
:root {
  --bg: #2b1e3e;
  --accent: #4a4e8f;
  --accent-soft: #a490c2;
  --surface: #e6e6fa;
  --text-on-dark: #e6e6fa;
}
body { background: var(--bg); color: var(--text-on-dark); font-family: Inter, system-ui, sans-serif; }
h1, h2, h3 { font-family: Syne, system-ui, sans-serif; }
```
