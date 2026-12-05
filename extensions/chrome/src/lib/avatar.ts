// Deterministic avatar derivation — hashes a string into a hue + initials.
// Used wherever the API does not return a real avatar URL.

const PALETTE = [
  ['#3b82f6', '#1d4ed8'],
  ['#8b5cf6', '#6d28d9'],
  ['#06b6d4', '#0e7490'],
  ['#10b981', '#047857'],
  ['#f59e0b', '#b45309'],
  ['#ef4444', '#b91c1c'],
  ['#ec4899', '#be185d'],
  ['#6366f1', '#4338ca'],
];

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function hash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function avatarColors(seed: string): { from: string; to: string } {
  const pair = PALETTE[hash(seed) % PALETTE.length];
  return { from: pair[0], to: pair[1] };
}

export function avatarStyle(seed: string): string {
  const { from, to } = avatarColors(seed);
  return `background: linear-gradient(135deg, ${from}, ${to});`;
}
