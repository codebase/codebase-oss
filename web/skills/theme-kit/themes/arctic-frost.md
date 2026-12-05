# Arctic Frost

Crisp clean blue. Reads as clinical, precise, trustworthy. Best for healthcare, cleantech, pharma, fintech.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#fafafa` | Crisp white — page background |
| `--accent` | `#4a6fa5` | Steel blue — primary CTA, links |
| `--accent-soft` | `#d4e4f7` | Ice blue — hover, subtle highlights |
| `--surface` | `#c0c0c0` | Silver — borders, dividers |

This theme inverts: white surface dominates, deep blue is the only accent.

## Typography

- **Headings**: `IBM Plex Sans` (600) — clean, slightly technical
- **Body**: `IBM Plex Sans` (400) — same family

## Tailwind snippet

```ts
extend: {
  colors: {
    'arctic': {
      bg: '#fafafa',
      accent: '#4a6fa5',
      'accent-soft': '#d4e4f7',
      surface: '#fafafa',
      border: '#c0c0c0',
    },
  },
  fontFamily: {
    sans: ['IBM Plex Sans', 'system-ui', 'sans-serif'],
  },
}
```

## CSS variables (vanilla)

```css
:root {
  --bg: #fafafa;
  --accent: #4a6fa5;
  --accent-soft: #d4e4f7;
  --surface: #fafafa;
  --border: #c0c0c0;
  --text: #1a2332;
}
body { background: var(--surface); color: var(--text); font-family: 'IBM Plex Sans', system-ui, sans-serif; }
```
