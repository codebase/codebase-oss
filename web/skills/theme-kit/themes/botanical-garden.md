# Botanical Garden

Vibrant garden colors. Reads as fresh, organic, alive. Good for food, farm-to-table, botanical, natural products.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#4a7c59` | Fern green — primary surfaces, headlines |
| `--accent` | `#f9a620` | Marigold — primary CTA |
| `--accent-soft` | `#b7472a` | Terracotta — secondary accent |
| `--surface` | `#f5f3ed` | Cream — page background |

Three distinct accents — use the rule of one-third: 60% surface, 30% green, 10% marigold + terracotta combined.

## Typography

- **Headings**: `Recoleta` (if available) or `Fraunces` (700) — friendly characterful serif
- **Body**: `Manrope` (400) — clean readable sans

## Tailwind snippet

```ts
extend: {
  colors: {
    'botanical': {
      bg: '#4a7c59',
      accent: '#f9a620',
      'accent-soft': '#b7472a',
      surface: '#f5f3ed',
    },
  },
  fontFamily: {
    display: ['Fraunces', 'serif'],
    sans: ['Manrope', 'system-ui', 'sans-serif'],
  },
}
```

## CSS variables

```css
:root {
  --bg: #4a7c59;
  --accent: #f9a620;
  --accent-soft: #b7472a;
  --surface: #f5f3ed;
  --text: #2d4a2b;
}
body { background: var(--surface); color: var(--text); font-family: Manrope, system-ui, sans-serif; }
h1, h2, h3 { font-family: Fraunces, serif; }
```
