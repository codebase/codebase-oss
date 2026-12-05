export type PricingTokens = ReturnType<typeof pricingTokens>;

export function pricingTokens(isDark: boolean) {
  return {
    pageBg: isDark ? '#060010' : '#fff',
    cardBg: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)',
    cardBgHighlighted: isDark ? 'rgba(59,130,246,0.04)' : 'rgba(59,130,246,0.03)',
    cardBorder: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    cardBorderHighlighted: 'rgba(59,130,246,0.3)',
    cardBorderHover: 'rgba(59,130,246,0.2)',
    cardBorderHoverHighlighted: 'rgba(59,130,246,0.5)',
    cardBorderDanger: 'rgba(239,68,68,0.3)',
    divider: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)',
    tableBg: isDark ? '#111' : '#f8f8f8',
    tableBorder: isDark ? '#1e1e1e' : '#e5e5e5',
    tableRowBorder: isDark ? '#161616' : '#f0f0f0',
    accent: '#3b82f6',
    accentGlow: '0 0 40px rgba(59,130,246,0.1)',
    accentGlowDanger: '0 0 40px rgba(239,68,68,0.1)',
    text: isDark ? '#fff' : '#000',
    textMuted: isDark ? '#888' : '#666',
    labelMuted: isDark ? '#666' : '#999',
    radiusCard: 16,
    radiusCallout: 12,
    radiusDense: 8,
    blur: 'blur(8px)',
    transition: 'all 0.3s cubic-bezier(0.25, 0.1, 0.25, 1)',
    gradientText: ['#3b82f6', '#06b6d4', '#8b5cf6', '#3b82f6'] as const,
  };
}
