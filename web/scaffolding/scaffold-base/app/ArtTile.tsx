"use client";

// Deterministic on-page generative art. Every collectible is drawn from its
// seed, so the same token always renders the same sigil — no external asset,
// no gradient-box placeholder. Used for the hero preview and the mint gallery.
// If a real image is supplied later, drop it in public/ and render that instead.

// Curated duotones (bg-accent, highlight). High contrast on the dark canvas,
// deliberately varied, no lazy purple wash.
const PALETTE: [string, string][] = [
  ["#3d7bff", "#a9c9ff"], // base blue
  ["#f5a623", "#ffdc9a"], // amber
  ["#2ec4b6", "#9af2e7"], // teal
  ["#ff5c7c", "#ffb3c4"], // rose
  ["#5be39b", "#c4ffd8"], // mint green
  ["#c97b4a", "#f0c39a"], // copper
];

// Stable 32-bit hash of the seed string (FNV-1a).
function hash32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Small deterministic PRNG (mulberry32) so a seed always yields the same art.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function ArtTile({
  seed,
  className,
  animate = false,
}: {
  seed: string;
  className?: string;
  animate?: boolean;
}) {
  const rnd = mulberry32(hash32(seed));
  const [accent, glow] = PALETTE[Math.floor(rnd() * PALETTE.length)];
  const rings = 6 + Math.floor(rnd() * 5); // 6..10 concentric layers
  const sides = 3 + Math.floor(rnd() * 4); // triangle..hexagon
  const baseRot = rnd() * 360;
  const spin = 10 + Math.floor(rnd() * 22); // rotation step per ring
  const uid = `a${hash32(seed).toString(36)}`;

  const layers = Array.from({ length: rings }, (_, i) => {
    const t = rings > 1 ? i / (rings - 1) : 0;
    const r = 34 + t * 132;
    const rot = baseRot + i * spin;
    const points = Array.from({ length: sides }, (_, k) => {
      const angle = (k / sides) * Math.PI * 2 - Math.PI / 2;
      const x = 200 + r * Math.cos(angle);
      const y = 200 + r * Math.sin(angle);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    return {
      points,
      rot,
      stroke: i % 2 === 0 ? accent : glow,
      opacity: (0.95 - t * 0.55).toFixed(2),
      width: (2.4 - t * 1.4).toFixed(2),
    };
  });

  return (
    <svg
      viewBox="0 0 400 400"
      className={className}
      role="img"
      aria-label="Generative collectible artwork"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <radialGradient id={`${uid}-bg`} cx="50%" cy="42%" r="72%">
          <stop offset="0%" stopColor="#14161c" />
          <stop offset="100%" stopColor="#05060a" />
        </radialGradient>
        <radialGradient id={`${uid}-core`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={glow} />
          <stop offset="100%" stopColor={accent} />
        </radialGradient>
      </defs>

      <rect width="400" height="400" fill={`url(#${uid}-bg)`} />

      <g
        className={animate ? "art-spin" : undefined}
        style={{ transformOrigin: "200px 200px" }}
      >
        {layers.map((l, i) => (
          <polygon
            key={i}
            points={l.points}
            fill="none"
            stroke={l.stroke}
            strokeWidth={l.width}
            strokeOpacity={l.opacity}
            strokeLinejoin="round"
            transform={`rotate(${l.rot} 200 200)`}
          />
        ))}
        <circle cx="200" cy="200" r="16" fill={`url(#${uid}-core)`} />
      </g>
    </svg>
  );
}
