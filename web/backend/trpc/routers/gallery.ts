import { TRPCError } from '@trpc/server';
import { router, publicProcedure, authedProcedure } from '../trpc.js';
import { publishInput, unpublishInput, listGalleryInput, getProjectInput, forkInput } from '../schemas/gallery.js';
import { publishProject, unpublishProject, listGallery, getPublishedProject, getPublishStatus, forkAsTemplate } from '../../services/galleryService.js';

export const galleryRouter = router({
  publish: authedProcedure
    .input(publishInput)
    .mutation(async ({ input, ctx }) => {
      try {
        const result = await publishProject(ctx.userId, input.projectId, {
          title: input.title,
          description: input.description,
          tags: input.tags,
        });
        return { success: true as const, ...result };
      } catch (err: any) {
        throw new TRPCError({
          code: err.message?.includes('Not your') ? 'FORBIDDEN' : 'BAD_REQUEST',
          message: err.message,
        });
      }
    }),

  unpublish: authedProcedure
    .input(unpublishInput)
    .mutation(async ({ input, ctx }) => {
      try {
        await unpublishProject(ctx.userId, input.projectId);
        return { success: true as const };
      } catch (err: any) {
        throw new TRPCError({
          code: err.message?.includes('Not your') ? 'FORBIDDEN' : 'BAD_REQUEST',
          message: err.message,
        });
      }
    }),

  list: publicProcedure
    .input(listGalleryInput)
    .query(async ({ input }) => {
      return await listGallery(input);
    }),

  get: publicProcedure
    .input(getProjectInput)
    .query(async ({ input }) => {
      const project = await getPublishedProject(input.id);
      if (!project) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Project not found' });
      }
      return project;
    }),

  status: publicProcedure
    .input(getProjectInput)
    .query(async ({ input }) => {
      return await getPublishStatus(input.id);
    }),

  fork: authedProcedure
    .input(forkInput)
    .mutation(async ({ input, ctx }) => {
      try {
        const result = await forkAsTemplate(ctx.userId, input.projectId);
        return { success: true as const, ...result };
      } catch (err: any) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: err.message });
      }
    }),
});
