# Modern Minimalist

Sophisticated grayscale. Reads as serious and precise. Best for tech, architecture, design portfolios, data viz.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#36454f` | Charcoal — primary text, dark surfaces |
| `--accent` | `#708090` | Slate gray — secondary text, borders |
| `--accent-soft` | `#d3d3d3` | Light gray — dividers, disabled states |
| `--surface` | `#ffffff` | White — page background |

This palette has no real accent color — that's the point. If a CTA must pop, pair this theme with one chosen accent hex (e.g., `#ff5722` or `#0066ff`) used **only** on the primary button.

## Typography

- **Headings**: `Inter Tight` (700) — sharp geometric sans
- **Body**: `Inter` (400/500) — paired weight

Or for an editorial twist: `Söhne` if licensed, or fall back to `Inter Display` for headlines.

## Tailwind snippet

```ts
extend: {
  colors: {
    'mono': {
      bg: '#36454f',
      accent: '#708090',
      'accent-soft': '#d3d3d3',
      surface: '#ffffff',
    },
  },
  fontFamily: {
    display: ['Inter Tight', 'system-ui', 'sans-serif'],
    sans: ['Inter', 'system-ui', 'sans-serif'],
  },
}
```

## CSS variables (vanilla)

```css
:root {
  --bg: #36454f;
  --accent: #708090;
  --accent-soft: #d3d3d3;
  --surface: #ffffff;
  --text: #36454f;
}
body { background: var(--surface); color: var(--text); font-family: Inter, system-ui, sans-serif; }
h1, h2, h3 { font-family: 'Inter Tight', system-ui, sans-serif; }
```
