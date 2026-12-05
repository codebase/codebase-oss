/**
 * API Constants — shared limits and defaults for v1 routes (Q-79)
 *
 * Centralizes magic numbers so they're documented in one place
 * and can be tuned via env vars in production.
 */

/** Input validation limits */
export const PROMPT_MAX_CHARS = 50_000;
export const ROOM_NAME_MAX = 100;
export const TOPIC_MAX = 500;
export const MESSAGE_MAX_CHARS = 10_000;
export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 500;
export const TAGS_MAX = 10;
export const MESSAGES_ARRAY_MAX = 200;

/** File serving limits */
export const FILE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

/** Pagination defaults */
export const PAGE_LIMIT_DEFAULT = 50;
export const PAGE_LIMIT_MAX = 100;
export const CREDITS_LIMIT_MAX = 200;

/** API key generation */
export const API_KEY_RANDOM_BYTES = 24;
export const API_KEY_PREFIX_LEN = 16;

/** Admin dashboard */
export const DASHBOARD_WINDOW_DAYS_DEFAULT = 7;

/** Binary file extensions rejected by the text file-read endpoint */
export const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico',
  '.woff', '.woff2', '.ttf', '.eot',
  '.mp4', '.mp3', '.wav', '.ogg',
  '.zip', '.tar', '.gz', '.bz2', '.7z',
  '.pdf', '.exe', '.dll', '.so', '.dylib',
  '.wasm', '.bin',
]);
