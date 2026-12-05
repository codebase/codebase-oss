# Desert Rose

Soft sophisticated dusty rose. Reads as refined, feminine, premium. Good for fashion, beauty, weddings, boutique.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#5d2e46` | Deep burgundy — primary text, dark surfaces |
| `--accent` | `#d4a5a5` | Dusty rose — primary soft accent |
| `--accent-soft` | `#b87d6d` | Clay — secondary accent |
| `--surface` | `#e8d5c4` | Sand — page background |

## Typography

- **Headings**: `DM Serif Display` (400) — elegant high-contrast serif
- **Body**: `Outfit` (400) — clean geometric sans

## Tailwind snippet

```ts
extend: {
  colors: {
    'rose': {
      bg: '#5d2e46',
      accent: '#d4a5a5',
      'accent-soft': '#b87d6d',
      surface: '#e8d5c4',
    },
  },
  fontFamily: {
    display: ['DM Serif Display', 'serif'],
    sans: ['Outfit', 'system-ui', 'sans-serif'],
  },
}
```

## CSS variables

```css
:root {
  --bg: #5d2e46;
  --accent: #d4a5a5;
  --accent-soft: #b87d6d;
  --surface: #e8d5c4;
  --text: #5d2e46;
}
body { background: var(--surface); color: var(--text); font-family: Outfit, system-ui, sans-serif; }
h1, h2, h3 { font-family: 'DM Serif Display', serif; }
```
