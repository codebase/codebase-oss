# Golden Hour

Rich autumnal mustard. Reads as warm, artisan, inviting. Good for restaurants, hospitality, cozy lifestyle.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#4a403a` | Chocolate brown — primary text, dark surfaces |
| `--accent` | `#f4a900` | Mustard yellow — primary CTA |
| `--accent-soft` | `#c1666b` | Terracotta — secondary accent |
| `--surface` | `#d4b896` | Warm beige — page background (or `#faf7f0` for softer alt) |

## Typography

- **Headings**: `Playfair Display` (700) — elegant serif with strong contrast
- **Body**: `Lora` (400) — pairs naturally with Playfair

## Tailwind snippet

```ts
extend: {
  colors: {
    'golden': {
      bg: '#4a403a',
      accent: '#f4a900',
      'accent-soft': '#c1666b',
      surface: '#faf7f0',
    },
  },
  fontFamily: {
    display: ['Playfair Display', 'serif'],
    sans: ['Lora', 'Georgia', 'serif'],
  },
}
```

## CSS variables (vanilla)

```css
:root {
  --bg: #4a403a;
  --accent: #f4a900;
  --accent-soft: #c1666b;
  --surface: #faf7f0;
  --text: #4a403a;
}
body { background: var(--surface); color: var(--text); font-family: Lora, Georgia, serif; }
h1, h2, h3 { font-family: 'Playfair Display', serif; }
```
