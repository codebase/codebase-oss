/**
 * Image prompts that describe the physical subject, never the website.
 *
 * Text-to-image models take "for a booking site" or "hero image for a bike
 * repair website" literally and draw a website on a laptop. Every image a
 * build generates sits on a website, so the site itself must never reach the
 * prompt: the app description is reduced to its real-world subject, UI words
 * are stripped from model-written prompts, and a guard asking for a real
 * scene with no screens, interface or text is appended.
 */

export const IMAGE_PROMPT_MAX = 600;

const GUARD_MARKER = 'no user interface';
const PHOTO_GUARD = 'Real-world photograph of the physical scene, natural light. No screens, no user interface, no website, no text.';
const STYLED_GUARD = 'No screens, no user interface, no website, no text.';
const LOGO_GUARD = 'No screens, no user interface, no website.';

const STYLE_RE = /\b(illustrat\w*|vector|flat design|icon|logo|emblem|3d render|render(ed|ing)?|watercolou?r|painting|painted|cartoon|pixel art|line art|isometric|claymation|sketch|drawing|anime|low[- ]poly)\b/i;
const LOGO_RE = /\b(icon|logo|emblem|wordmark|monogram)\b/i;

// Software nouns, longest first so "landing page" goes before "page".
const UI_NOUN = String.raw`(?:web\s*site|website|web\s*page|webpage|landing\s+page|home\s*page|web\s*app|mobile\s+app|app\s+screen|online\s+(?:shop|store)|booking\s+(?:site|page|form|system|widget|app|flow)|(?:contact|sign[\s-]?up|signup|order|web|online|booking)\s+forms?|user\s+interface|dashboard|screenshot|mock-?up|wireframe|navbar|navigation\s+bar|\bui\b|\bux\b|(?<!\b(?:construction|camp|building|job|work|historic|archaeological|heritage|dig|burial|launch|test|beach)\s+)\bsite\b|\bapp\b)s?`;

const DEVICE = String.raw`(?:laptop|tablet|phone|smartphone|computer|monitor|desktop|ipad|iphone|device|browser|screen)`;

const REWRITES = [
  // "hero image for", "gallery photo of": layout words, not subjects.
  [/\b(?:hero|banner|header|gallery|section|card|cover|feature)\s+(?:images?|photos?|pictures?|shots?|graphics?|banners?)\b(?:\s+(?:for|of)\b)?/gi, ''],
  // "on a laptop screen", "displayed on a tablet"
  [new RegExp(String.raw`\b(?:(?:displayed|shown)\s+)?on\s+(?:an?\s+|the\s+)?${DEVICE}(?:\s+screens?)?\b`, 'gi'), ''],
  [new RegExp(String.raw`\b${DEVICE}\s+(?:screens?|windows?|displays?|mock-?ups?)\b`, 'gi'), ''],
  [new RegExp(String.raw`\b${UI_NOUN}`, 'gi'), ''],
  [/\bminimal\s+(?=,|\.|$)/gi, ''],
];

function tidy(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    // Prepositions and articles left dangling by a removed noun.
    .replace(/\b(?:for|of|on|in|with|to|from)\s+(?:(?:an?|the|our|my|your)\s+)?(?=[,.;:]|$)/gi, '')
    .replace(/\b(?:an?|the)\s+(?=[,.;:]|$)/gi, '')
    .replace(/\s+(?:showing|displaying|featuring|with)\s*(?=[,.;:]|$)/gi, '')
    .replace(/^\s*(?:(?:for|of|on)\s+)?(?:an?\s+|the\s+)?(?=\S)/i, (m) => (/\b(for|of|on)\b/i.test(m) ? '' : m))
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/^[\s,.;:-]+|[\s,;:-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Strip website / UI / device-screen wording from an image prompt. */
export function sanitizeImagePrompt(prompt) {
  const original = String(prompt || '').replace(/\s+/g, ' ').trim();
  let out = original;
  for (const [re, replacement] of REWRITES) out = out.replace(re, replacement);
  out = tidy(out);
  return out === tidy(original) ? original : out;
}

/**
 * The real-world subject of an app description: "A booking site for a
 * neighborhood bike repair shop, with services…" → "a neighborhood bike
 * repair shop". Empty when the description names no physical subject.
 */
export function subjectFromAppDescription(description) {
  let text = String(description || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  text = text.split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, '');
  text = text.replace(/^(?:please\s+)?(?:build|create|make|design|generate)\s+(?:me\s+|us\s+)?/i, '');
  const forMatch = text.match(new RegExp(String.raw`^.{0,60}?${UI_NOUN}[^,]*?\b(?:for|about)\s+(.+)$`, 'i'));
  if (forMatch) text = forMatch[1];
  else if (new RegExp(String.raw`^(?:an?\s+|the\s+)?(?:\w+\s+){0,2}${UI_NOUN}\b`, 'i').test(text)) return '';
  // Everything after the subject is a feature list.
  text = text.split(/,|;|\s+(?:with|where|that|which|so|to|including|featuring|plus)\s+|\s+and\s+(?:a|an)\s+(?:form|way|page|place)\b/i)[0];
  return sanitizeImagePrompt(text).slice(0, 120).trim();
}

/** Sanitize a prompt and append the no-UI guard, once, within the limit. */
export function finalizeImagePrompt(prompt) {
  const text = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (text.toLowerCase().includes(GUARD_MARKER)) return text.slice(0, IMAGE_PROMPT_MAX);
  const subject = sanitizeImagePrompt(text) || 'image';
  const guard = LOGO_RE.test(subject) ? LOGO_GUARD : STYLE_RE.test(subject) ? STYLED_GUARD : PHOTO_GUARD;
  const room = IMAGE_PROMPT_MAX - guard.length - 2;
  const body = subject.slice(0, room).replace(/[\s,;:.]+$/, '');
  return `${body}. ${guard}`;
}
