const CONVEX_RETRY_DELAYS_MS = [200, 600, 1800];

export async function callInternalProjectsMutation(name, args, { log } = {}) {
  let lastErr = null;
  try {
    const { convexMutation } = await import('../../lib/convexClient.js');
    const mod = await import('../../../convex/_generated/api.js').catch(() => null);
    const fn = mod?.internal?.projects?.[name];
    if (!fn) {
      log?.warn?.('Convex function not found', { name, modLoaded: !!mod });
      return false;
    }

    for (let attempt = 0; attempt <= CONVEX_RETRY_DELAYS_MS.length; attempt++) {
      try {
        await convexMutation(fn, args);
        if (attempt > 0) {
          log?.info?.('Convex projects mutation succeeded on retry', { name, attempt });
        }
        return true;
      } catch (err) {
        lastErr = err;
        const delay = CONVEX_RETRY_DELAYS_MS[attempt];
        if (delay === undefined) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  } catch (err) {
    lastErr = err;
  }
  log?.warn?.('Convex projects mutation failed after retries', {
    name,
    error: lastErr?.message,
    projectId: args?.projectId,
  });
  return false;
}

export async function settleProjectStatus(session, status, { log } = {}) {
  if (!session?.projectId || !session?.userId || session.userId === 'anonymous' || session.userId.startsWith('anon_')) {
    return false;
  }

  let lastErr = null;
  try {
    const { convexMutation } = await import('../../lib/convexClient.js');
    const mod = await import('../../../convex/_generated/api.js').catch(() => null);
    // updateStatus is an internalMutation (convex/projects.ts), so it is only
    // reachable through `internal` — resolving it off `api` yields undefined
    // and silently strands every terminal status, success and failure alike.
    const fn = mod?.internal?.projects?.updateStatus;
    if (!fn) {
      log?.warn?.('Convex project status function not found', { status, modLoaded: !!mod });
      return false;
    }

    for (let attempt = 0; attempt <= CONVEX_RETRY_DELAYS_MS.length; attempt++) {
      try {
        await convexMutation(fn, {
          projectId: session.projectId,
          userId: session.userId,
          status,
        });
        return true;
      } catch (err) {
        lastErr = err;
        const delay = CONVEX_RETRY_DELAYS_MS[attempt];
        if (delay === undefined) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  } catch (err) {
    lastErr = err;
  }

  log?.warn?.('Convex project status update failed after retries', {
    status,
    error: lastErr?.message,
    projectId: session.projectId,
  });
  return false;
}
