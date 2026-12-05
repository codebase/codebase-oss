import { z } from 'zod';

// userId is no longer accepted on the wire — balance / usage / upgrade
// are authedProcedure and read identity from ctx.userId.

export const usageInput = z.object({
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

export const upgradeInput = z.object({
  planId: z.string().min(1, 'planId is required'),
});
