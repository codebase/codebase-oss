/**
 * Presence Identity (Q-55)
 *
 * Deterministic display name and avatar color assignment for multiplayer.
 * Mirrors the frontend implementation in app/workspace/utils.ts so the
 * same userId always resolves to the same name and color on both sides.
 */

const ADJECTIVES = [
  'vivid', 'swift', 'bold', 'calm', 'deep', 'fair', 'keen', 'warm',
  'bright', 'quick', 'smart', 'crisp', 'fresh', 'cool', 'sleek',
  'prime', 'noble', 'agile', 'lucid', 'rapid', 'sharp', 'clear',
  'grand', 'light', 'pure', 'dark', 'soft', 'wild', 'neat', 'fine',
];

const NOUNS = [
  'craft', 'spark', 'forge', 'bloom', 'quest', 'drift', 'pulse',
  'wave', 'beam', 'gate', 'flux', 'reef', 'peak', 'core', 'edge',
  'node', 'mesh', 'orb', 'arc', 'prism', 'vault', 'nexus', 'grid',
  'hive', 'lens', 'dock', 'helm', 'sail', 'cove', 'pine',
];

const AVATAR_PALETTE = [
  '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899',
  '#14b8a6', '#f43f5e', '#6366f1', '#84cc16',
];

function hashCode(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return hash;
}

function capitalize(s) {
  return s[0].toUpperCase() + s.slice(1);
}

/**
 * Generate a deterministic display name from an anonymous user ID.
 * @param {string} id
 * @returns {string} e.g. "Swift Prism"
 */
export function generateAnonDisplayName(id) {
  const h = hashCode(id || 'anonymous');
  const adj = ADJECTIVES[Math.abs(h) % ADJECTIVES.length];
  const noun = NOUNS[Math.abs(h >> 8) % NOUNS.length];
  return `${capitalize(adj)} ${capitalize(noun)}`;
}

/**
 * Assign a deterministic avatar color from the palette.
 * @param {string} userId
 * @returns {string} hex color
 */
export function assignAvatarColor(userId) {
  return AVATAR_PALETTE[Math.abs(hashCode(userId)) % AVATAR_PALETTE.length];
}

/**
 * Resolve display name for a user. Authenticated users get their name
 * from the session; anonymous users get a generated name.
 * @param {string} userId
 * @returns {string}
 */
export function resolveDisplayName(userId) {
  if (!userId || userId === 'anonymous' || userId.startsWith('anon_')) {
    return generateAnonDisplayName(userId);
  }
  // For authenticated users, strip the provider prefix for readability.
  // e.g. "google-oauth2|12345" → "12345" (the frontend has the real name)
  // TODO: look up real name from Convex user record
  return userId.includes('|') ? userId.split('|').pop() : userId;
}
