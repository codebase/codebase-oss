/**
 * Share links and listing types for the Publish → Base launch checklist.
 *
 * The backend hands back `listing` with a Base publish
 * (backend/services/baseListing.js); this module only derives the share
 * surfaces from it. Farcaster's compose intent takes the text and the live
 * URL as an embed so clients unfurl the mini-app card
 * (https://farcaster.xyz/~/compose?text=…&embeds[]=…); X takes text + url.
 */

export interface BaseListing {
  name: string;
  tagline: string;
  description: string;
  category: string;
  primaryUrl: string;
  iconUrl: string | null;
  ogImageUrl: string | null;
  baseDevUrl: string;
  limits: { name: number; tagline: number; description: number };
}

export const FARCASTER_COMPOSE_URL = 'https://farcaster.xyz/~/compose';
export const X_INTENT_URL = 'https://x.com/intent/tweet';

/** Farcaster casts cap at 320 bytes; stay well under it so the embed always fits. */
export const CAST_TEXT_MAX = 280;

/** The prefilled share text: what the app is, truthfully, with the URL left to the embed. */
export function shareText({ name, tagline }: { name: string; tagline?: string | null }): string {
  const cleanName = name.trim() || 'My Base app';
  const cleanTagline = (tagline || '').trim().replace(/[.!?]+$/, '');
  const text = cleanTagline ? `${cleanName} is live on Base. ${cleanTagline}.` : `${cleanName} is live on Base.`;
  return text.length > CAST_TEXT_MAX ? `${text.slice(0, CAST_TEXT_MAX - 1).trimEnd()}…` : text;
}

export function farcasterComposeUrl({ text, embed }: { text: string; embed: string }): string {
  return `${FARCASTER_COMPOSE_URL}?text=${encodeURIComponent(text)}&embeds[]=${encodeURIComponent(embed)}`;
}

export function xPostUrl({ text, url }: { text: string; url: string }): string {
  return `${X_INTENT_URL}?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

export interface ShareLinks {
  text: string;
  farcaster: string;
  x: string;
}

export function shareLinks({ name, tagline, url }: { name: string; tagline?: string | null; url: string }): ShareLinks {
  const text = shareText({ name, tagline });
  return { text, farcaster: farcasterComposeUrl({ text, embed: url }), x: xPostUrl({ text, url }) };
}
