# Ocean Depths

Calm, professional, maritime. Reads as serious and trustworthy. Good for SaaS, finance, consulting.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#1a2332` | Deep navy — primary background (dark theme) or page footer |
| `--accent` | `#2d8b8b` | Teal — buttons, links, focused inputs |
| `--accent-soft` | `#a8dadc` | Seafoam — hover states, subtle highlights |
| `--surface` | `#f1faee` | Cream — page background (light theme), card surfaces |

## Typography

- **Headings**: `Manrope` (700) — clean geometric sans, holds at large sizes
- **Body**: `Manrope` (400/500) — same family for cohesion

Load via Google Fonts: `Manrope:wght@400;500;700`

## Tailwind snippet

```ts
// tailwind.config.ts
extend: {
  colors: {
    'ocean': {
      bg: '#1a2332',
      accent: '#2d8b8b',
      'accent-soft': '#a8dadc',
      surface: '#f1faee',
    },
  },
  fontFamily: {
    sans: ['Manrope', 'system-ui', 'sans-serif'],
  },
}
```

## CSS variables (vanilla)

```css
:root {
  --bg: #1a2332;
  --accent: #2d8b8b;
  --accent-soft: #a8dadc;
  --surface: #f1faee;
  --text: #1a2332;
  --text-on-dark: #f1faee;
}
body { background: var(--surface); color: var(--text); font-family: Manrope, system-ui, sans-serif; }
```
