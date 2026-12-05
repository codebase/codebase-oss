/**
 * App Router — merges all tRPC sub-routers.
 *
 * The AppRouter type is exported for the frontend tRPC client.
 */
import { router } from '../trpc.js';
import { healthRouter } from './health.js';
import { modelsRouter } from './models.js';
import { creditsRouter } from './credits.js';
import { sessionsRouter } from './sessions.js';
import { galleryRouter } from './gallery.js';
import { arcadeRouter } from './arcade.js';

export const appRouter = router({
  health: healthRouter,
  models: modelsRouter,
  credits: creditsRouter,
  sessions: sessionsRouter,
  gallery: galleryRouter,
  arcade: arcadeRouter,
});

export type AppRouter = typeof appRouter;
