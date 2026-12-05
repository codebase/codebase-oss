import { router, publicProcedure } from '../trpc.js';
import { listModelsInput } from '../schemas/models.js';
import { getAllModels, getAllModelsGrouped, listProviders, DEFAULT_MODEL } from '../../providers/registry.js';

export const modelsRouter = router({
  list: publicProcedure
    .input(listModelsInput)
    .query(({ input }) => {
      const models = getAllModels({ includeUnavailable: input.all });
      const groupedModels = getAllModelsGrouped();
      return { models, groupedModels, defaultModel: DEFAULT_MODEL };
    }),

  providers: publicProcedure.query(() => ({
    providers: listProviders(),
  })),
});
