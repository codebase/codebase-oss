import { TRPCError } from '@trpc/server';
import { router, authedProcedure } from '../trpc.js';
import { saveSessionInput, listSessionsInput, getSessionInput, deleteSessionInput } from '../schemas/sessions.js';
import { saveSession, getUserSessions, getSession, deleteSession } from '../../services/sessionService.js';
import { projectService } from '../../services/projectService.js';

export const sessionsRouter = router({
  save: authedProcedure
    .input(saveSessionInput)
    .mutation(async ({ input, ctx }) => {
      let actualProjectPath: string | null = input.projectPath ?? null;
      if (input.projectId && !actualProjectPath) {
        const cachedProject: any = projectService.getProjectById(input.projectId);
        if (cachedProject) {
          actualProjectPath = cachedProject.path;
        }
      }

      const saved: any = await (saveSession as any)({
        userId: ctx.userId,
        sessionId: input.sessionId,
        name: input.name || `Session ${new Date().toLocaleDateString()}`,
        messages: input.messages,
        projectId: input.projectId ?? null,
        model: input.model ?? null,
        projectPath: projectService.toRelativePath(actualProjectPath ?? '') || undefined,
      });

      return {
        success: true as const,
        session: {
          id: saved.$id as string,
          sessionId: saved.sessionId as string,
          name: saved.name as string,
          createdAt: saved.$createdAt as string,
          updatedAt: saved.$updatedAt as string,
        },
      };
    }),

  list: authedProcedure
    .input(listSessionsInput)
    .query(async ({ ctx }) => {
      const sessions: any[] = await getUserSessions(ctx.userId);
      return {
        success: true as const,
        sessions: sessions.map((s) => ({
          id: s.id as string,
          sessionId: s.sessionId as string,
          name: s.name as string,
          messageCount: (s.messages?.length ?? 0) as number,
          projectId: s.projectId as string | null,
          model: s.model as string | null,
          createdAt: s.createdAt as string,
          updatedAt: s.updatedAt as string,
        })),
      };
    }),

  get: authedProcedure
    .input(getSessionInput)
    .query(async ({ input, ctx }) => {
      const session = await getSession(ctx.userId, input.sessionId);
      if (!session) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Session not found' });
      }
      return { success: true as const, session };
    }),

  delete: authedProcedure
    .input(deleteSessionInput)
    .mutation(async ({ input, ctx }) => {
      const session = await getSession(ctx.userId, input.sessionId);
      if (!session) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Session not found' });
      }

      const deleted = await deleteSession(ctx.userId, input.sessionId);
      if (!deleted) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Session not found' });
      }

      return { success: true as const, message: 'Session deleted successfully' };
    }),
});
