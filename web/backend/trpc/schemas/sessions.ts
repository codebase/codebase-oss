import { z } from 'zod';

// userId is no longer accepted on the wire — every session-touching
// procedure is authedProcedure and reads identity from ctx.userId.

export const saveSessionInput = z.object({
  sessionId: z.string().min(1),
  name: z.string().optional(),
  messages: z.array(z.object({
    role: z.enum(['user', 'assistant', 'system']),
    content: z.string(),
    timestamp: z.string().optional(),
  })).default([]),
  projectId: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  projectPath: z.string().nullable().optional(),
});

export const listSessionsInput = z.object({}).optional();

export const getSessionInput = z.object({
  sessionId: z.string().min(1),
});

export const deleteSessionInput = z.object({
  sessionId: z.string().min(1),
});
