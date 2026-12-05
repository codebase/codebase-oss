# Sunset Boulevard

Warm, energetic, golden-hour coral. Reads as creative and inviting. Good for lifestyle, events, agencies.

## Palette

| Token | Hex | Role |
|---|---|---|
| `--bg` | `#264653` | Deep teal-purple — primary text, dark surfaces |
| `--accent` | `#e76f51` | Burnt orange — primary CTA |
| `--accent-soft` | `#f4a261` | Coral — secondary accent, hover |
| `--surface` | `#e9c46a` | Warm sand — page background (use sparingly; #fff8e7 for a softer alt) |

## Typography

- **Headings**: `Fraunces` (700) — characterful serif with optical sizing
- **Body**: `Inter Tight` (400/500) — neutral sans counterbalances the serif

## Tailwind snippet

```ts
extend: {
  colors: {
    'sunset': {
      bg: '#264653',
      accent: '#e76f51',
      'accent-soft': '#f4a261',
      surface: '#e9c46a',
    },
  },
  fontFamily: {
    display: ['Fraunces', 'serif'],
    sans: ['Inter Tight', 'system-ui', 'sans-serif'],
  },
}
```

## CSS variables (vanilla)

```css
:root {
  --bg: #264653;
  --accent: #e76f51;
  --accent-soft: #f4a261;
  --surface: #fff8e7;
  --text: #264653;
}
body { background: var(--surface); color: var(--text); font-family: 'Inter Tight', system-ui, sans-serif; }
h1, h2, h3 { font-family: Fraunces, serif; }
```
