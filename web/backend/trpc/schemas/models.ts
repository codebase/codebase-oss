import { z } from 'zod';

export const listModelsInput = z.object({
  all: z.boolean().default(true),
});
