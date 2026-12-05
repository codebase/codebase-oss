/**
 * HTTP answers for deploy failures, shared by the browser route
 * (routes/deploy.js) and the API route (routes/v1/deploys.js) so an agent sees
 * the same status and machine-readable `code` a person does. Anything this
 * does not recognise stays a 502 at the caller.
 */
const PASS_THROUGH = new Set([400, 409, 422, 503]);

const BY_CODE = {
  NOT_CONNECTED: 409,
  NO_OUTPUT: 400,
  NO_PUBLISHABLE_OUTPUT: 400,
  PROVIDER_TARGET_REQUIRED: 400,
  NOT_CONFIGURED: 503,
  cdn_secret_findings: 422,
};

/** `{ status, body }` for a recognised failure, or null. */
export function deployErrorResponse(err) {
  const status = BY_CODE[err?.code] ?? (PASS_THROUGH.has(err?.status) ? err.status : null);
  if (!status) return null;
  const body = { error: err.message };
  if (err.code) body.code = err.code;
  if (err.code === 'NOT_CONNECTED') body.reconnect = true;
  if (err.code === 'NOT_CONFIGURED') body.notConfigured = true;
  if (Array.isArray(err.findings)) body.findings = err.findings;
  if (err.details && typeof err.details === 'object') body.details = err.details;
  return { status, body };
}
