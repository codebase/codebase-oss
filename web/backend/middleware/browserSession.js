/**
 * Restrict a route to the signed-in browser session. Mount after
 * requireAuthOrSession, which marks a verified cookie — and the web app's own
 * bearer token (app/api/trpc-token) — as client_id 'session'. CLI, device-flow
 * and session-attach tokens carry another client_id and are refused whatever
 * scopes they hold: these routes reveal secrets or act on the whole account.
 */
export function requireBrowserSessionCaller(req, res, next) {
  if (req.auth?.client_id === 'session') return next();
  return res.status(403).json({
    error: 'session_required',
    error_description: 'This action is only available from a signed-in browser session.',
  });
}
