// Display helpers for an API key — never log or display the full secret.

export function fingerprint(key: string): string {
  if (!key) return '';
  const trimmed = key.trim();
  if (trimmed.length <= 12) return `${trimmed.slice(0, 4)}…`;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

export function isLikelyValidShape(key: string): boolean {
  const t = key.trim();
  if (t.length < 20) return false;
  return /^[A-Za-z0-9_\-.]+$/.test(t);
}
