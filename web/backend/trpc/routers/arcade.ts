import { router, publicProcedure } from '../trpc.js';
import { gameIdInput, submitScoreInput } from '../schemas/arcade.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '../../../data/leaderboards');
const MAX_ENTRIES = 20;
const MIN_SCORE = 5000;

async function ensureDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

function leaderboardPath(gameId: string) {
  return path.join(DATA_DIR, `${gameId}.json`);
}

async function readLeaderboard(gameId: string) {
  try {
    const data = await fs.readFile(leaderboardPath(gameId), 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

async function writeLeaderboard(gameId: string, entries: any[]) {
  await ensureDir();
  await fs.writeFile(leaderboardPath(gameId), JSON.stringify(entries, null, 2));
}

export const arcadeRouter = router({
  leaderboard: publicProcedure
    .input(gameIdInput)
    .query(async ({ input }) => {
      const entries = await readLeaderboard(input.gameId);
      return { entries };
    }),

  submitScore: publicProcedure
    .input(submitScoreInput)
    .mutation(async ({ input }) => {
      if (input.score < MIN_SCORE) {
        throw new Error(`Score must be at least ${MIN_SCORE}`);
      }
      const entries = await readLeaderboard(input.gameId);

      const entry = {
        initials: input.initials,
        score: input.score,
        wave: input.wave,
        date: new Date().toISOString(),
      };

      entries.push(entry);
      entries.sort((a: any, b: any) => b.score - a.score);
      const trimmed = entries.slice(0, MAX_ENTRIES);

      await writeLeaderboard(input.gameId, trimmed);

      const rank = trimmed.findIndex((e: any) => e === entry) + 1;
      return { rank: rank || null, entries: trimmed };
    }),
});
