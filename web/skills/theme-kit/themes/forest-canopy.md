# Forest Canopy

Grounded, natural, organic green. Reads as sustainable and trustworthy. Good for wellness, outdoor, eco.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#2d4a2b` | Forest green — primary dark surfaces, primary text |
| `--accent` | `#7d8471` | Sage — secondary surfaces, muted accent |
| `--accent-soft` | `#a4ac86` | Olive — hover, subtle highlights |
| `--surface` | `#faf9f6` | Ivory — page background |

## Typography

- **Headings**: `Cardo` (700) — refined serif with warmth
- **Body**: `Inter` (400) — restrained sans

## Tailwind snippet

```ts
extend: {
  colors: {
    'forest': {
      bg: '#2d4a2b',
      accent: '#7d8471',
      'accent-soft': '#a4ac86',
      surface: '#faf9f6',
    },
  },
  fontFamily: {
    display: ['Cardo', 'serif'],
    sans: ['Inter', 'system-ui', 'sans-serif'],
  },
}
```

## CSS variables (vanilla)

```css
:root {
  --bg: #2d4a2b;
  --accent: #7d8471;
  --accent-soft: #a4ac86;
  --surface: #faf9f6;
  --text: #2d4a2b;
}
body { background: var(--surface); color: var(--text); font-family: Inter, system-ui, sans-serif; }
h1, h2, h3 { font-family: Cardo, serif; }
```
