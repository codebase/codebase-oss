import { z } from 'zod';

// userId is no longer accepted on the wire for mutating procedures —
// publish/unpublish/fork are authedProcedure and read identity from
// ctx.userId. List/get/status remain public.

export const publishInput = z.object({
  projectId: z.string().min(1),
  title: z.string().default('Untitled'),
  description: z.string().default(''),
  tags: z.array(z.string()).default([]),
});

export const unpublishInput = z.object({
  projectId: z.string().min(1),
});

export const listGalleryInput = z.object({
  page: z.number().int().min(1).default(1),
  limit: z.number().int().min(1).max(50).default(12),
  tag: z.string().optional(),
  search: z.string().optional(),
});

export const getProjectInput = z.object({
  id: z.string().min(1),
});

export const forkInput = z.object({
  projectId: z.string().min(1),
});
