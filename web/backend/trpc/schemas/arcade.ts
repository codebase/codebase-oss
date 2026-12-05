import { z } from 'zod';

export const gameIdInput = z.object({
  gameId: z.string().regex(/^[a-z0-9_-]+$/, 'Invalid game ID'),
});

export const submitScoreInput = z.object({
  gameId: z.string().regex(/^[a-z0-9_-]+$/, 'Invalid game ID'),
  initials: z.string().regex(/^[A-Z]{3}$/, 'Initials must be exactly 3 uppercase letters'),
  score: z.number().int().min(0, 'Score must be a positive number'),
  wave: z.number().int().min(0, 'Wave must be a positive number'),
});
