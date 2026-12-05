/**
 * Provider Error Classifier
 *
 * Upstream LLM provider errors (Anthropic, OpenAI, Google, MiniMax, Z.ai, etc.)
 * can reveal sensitive operational state about our account — insufficient
 * credits, quota exhaustion, suspended billing tier, unpaid invoices. These
 * must not appear verbatim in user-visible chat, build history, or WS toasts.
 *
 * This module classifies a raw error (Error object or string) and returns:
 *   - code:          opaque short code operators can look up
 *   - publicMessage: user-safe message that acknowledges the failure without
 *                    exposing the reason
 *   - privateDetail: full raw error string for server logs + operator debug WS
 *   - category:      machine-readable category for filtering
 *
 * The classifier is keyword-based because provider error shapes differ wildly.
 * The mapping is intentionally loose: when in doubt, classify as PROV-XXX and
 * hide the detail. False positives hide information the user could have seen;
 * false negatives leak information we don't want leaked. Bias toward hiding.
 */

/**
 * Dead-account wording from specific providers, shared by both lists below.
 * Moonshot: exceeded_current_quota_error / "account ... is suspended".
 * MiniMax: base_resp status_code 1008 (insufficient balance). Zhipu: 1309
 * (plan expired), 1113 (arrears), and its Chinese messages. Xiaomi MiMo and
 * others: "balance is insufficient", "subscription has expired".
 */
const ACCOUNT_DEAD_PATTERNS = [
  /exceeded_current_quota_error/i,
  /account\b[^.]{0,60}\bis\s+(suspended|deactivated|disabled)/i,
  /"status_code"\s*:\s*1008\b/,
  /"code"\s*:\s*"?(1309|1113)\b/,
  /balance\s+(is\s+)?(insufficient|not\s+enough|exhausted|depleted)/i,
  /(subscription|plan|package)\s+(has\s+|is\s+)?(expired|lapsed)/i,
  /(run|ran)\s+out\s+of\s+credits?/i,
  /余额不足|欠费|请充值|(套餐|订阅|资源包).{0,6}(已过期|已到期)/,
];

const BILLING_PATTERNS = [
  /insufficient[\s_-]*(credit|balance|fund|quota)/i,
  /credit[\s_-]*balance/i,
  /quota[\s_-]*(exceed|exhaust|reach)/i,
  /payment[\s_-]*(required|failed|declin)/i,
  /billing[\s_-]*(issue|error|tier|plan|suspend)/i,
  /account[\s_-]*(suspend|disabl|lock|unpaid|unbill)/i,
  /subscription[\s_-]*(expire|inactive|cancel)/i,
  /\bunpaid\b/i,
  /\barrears\b/i,
  /plan[\s_-]*(required|upgrade|tier)/i,
  /exceed(ed)?\s+your\s+(current\s+)?(quota|usage|tier|plan|balance)/i,
  /you\s+(have\s+)?exceeded/i,
  /not\s+enough\s+(credit|token|quota|balance)/i,
  /spending[\s_-]*limit/i,
  /usage[\s_-]*limit[\s_-]*(reach|exceed|hit)/i,
  /(package|plan)\s+(has\s+)?expired/i,
  /renew(ing|al)?\s+(the\s+|your\s+)?(subscription|plan|package)/i,
  /billing_error/i,
  ...ACCOUNT_DEAD_PATTERNS,
];

/**
 * Failures that will not clear on a retry: the account behind the provider
 * is out of quota, unpaid, expired, or its key is gone. Narrower than
 * BILLING_PATTERNS on purpose — this trips a breaker for minutes, so a
 * plain rate limit ("you have exceeded 60 RPM") must never match.
 */
const EXHAUSTION_PATTERNS = [
  /insufficient[\s_-]*(credit|balance|fund|quota)/i,
  /credit[\s_-]*balance/i,
  /exceeded\s+your\s+(current\s+)?quota/i,
  /billing[\s_-]*(error|issue|suspend|hard[\s_-]*limit)/i,
  /payment[\s_-]*(required|failed|declin)/i,
  /account[\s_-]*(suspend|disabl|deactivat|unpaid)/i,
  /subscription[\s_-]*(expire|inactive|cancel)/i,
  /renew(ing|al)?\s+(the\s+|your\s+)?(subscription|plan|package)/i,
  /(package|plan)\s+(has\s+)?expired/i,
  // Zhipu: 1309 = GLM Coding Plan expired, 1113 = account in arrears.
  /"code"\s*:\s*"?(1309|1113)\b/,
  /\bunpaid\b|\barrears\b|\boverdue\b|\bdelinquent\b/i,
  /not\s+enough\s+(credit|balance)/i,
  ...ACCOUNT_DEAD_PATTERNS,
];

/**
 * Is this upstream failure a dead account rather than a busy one?
 *
 * @param {number|null|undefined} statusCode
 * @param {string} body - raw response body or error message
 * @param {{ credentialsCount?: boolean }} [opts] - false for in-house origins,
 *   whose 401/403 means a stale routing key with its own failover path.
 * @returns {{ reason: 'billing'|'quota'|'credential' } | null}
 */
export function detectProviderExhaustion(statusCode, body, { credentialsCount = true } = {}) {
  const raw = toRawString(body);
  if (statusCode === 402) return { reason: 'billing' };
  if (matchesAny(raw, EXHAUSTION_PATTERNS)) {
    return { reason: /quota/i.test(raw) ? 'quota' : 'billing' };
  }
  if (credentialsCount && (statusCode === 401 || statusCode === 403)) {
    return { reason: 'credential' };
  }
  return null;
}

const RATE_LIMIT_PATTERNS = [
  /rate[\s_-]*limit/i,
  /too\s+many\s+requests/i,
  /throttl/i,
  /requests\s+per\s+(minute|second|day|hour)/i,
  /\bRPM\b|\bTPM\b/,
];

const CAPACITY_PATTERNS = [
  /overload/i,
  /capacity/i,
  /model\s+(is\s+)?(currently\s+)?unavailable/i,
  /service[\s_-]*unavailable/i,
];

/**
 * Classify a raw error into a sanitized shape suitable for client delivery.
 *
 * @param {Error|string|null|undefined} err - raw error or message
 * @param {object} [ctx] - optional context for the private log
 * @param {string} [ctx.provider]
 * @param {string} [ctx.model]
 * @param {number} [ctx.statusCode]
 * @returns {{ code: string, publicMessage: string, privateDetail: string, category: string, isRedacted: boolean }}
 */
/**
 * Send a classified error to a client via the provided sendAll broadcaster,
 * with the raw detail logged and mirrored to a private debug channel.
 *
 * Shared by nativeStreamProcessor (thrown errors, done events) and
 * buildEventProcessor (AgentEvent.ERROR). Keeps the redaction contract
 * in one place so the same rules apply to every leak point.
 *
 * @param {function} sendAll - broadcaster from sessionBroadcast
 * @param {Error|string} err
 * @param {object} session - session entry (reads sessionId/provider/model)
 * @param {{info: function, error: function}} log
 */
export function sendRedactedProviderError(sendAll, err, session, log) {
  const classified = classifyProviderError(err, {
    provider: session.provider,
    model: session.model,
  });
  sendAll('error', {
    message: classified.publicMessage,
    errorType: 'provider_error',
    code: classified.code,
  });

  try {
    import('../services/providerHealthMonitor.js').then(({ recordProviderError }) => {
      if (session.provider) {
        recordProviderError(session.provider, { category: classified.category, detail: classified.privateDetail });
      }
    });
  } catch { /* monitor not loaded yet */ }

  if (classified.isRedacted) {
    log.error('Provider error (redacted from client)', {
      sessionId: session.sessionId,
      provider: session.provider,
      model: session.model,
      code: classified.code,
      category: classified.category,
      detail: classified.privateDetail,
    });
    sendAll('provider-debug', {
      code: classified.code,
      category: classified.category,
      detail: classified.privateDetail,
      provider: session.provider,
      model: session.model,
    });
  }
}

export function classifyProviderError(err, ctx = {}) {
  const raw = toRawString(err);
  const statusCode = ctx.statusCode ?? err?.statusCode ?? extractStatus(raw);

  // Billing / quota / account issues — these are the ones we hide.
  if (statusCode === 402 || matchesAny(raw, BILLING_PATTERNS)) {
    return {
      code: 'PROV-BILL-01',
      publicMessage: 'The selected model provider returned a temporary warning (PROV-BILL-01). Try again in a moment, or pick a different model from the dropdown.',
      privateDetail: raw,
      category: 'billing',
      isRedacted: true,
    };
  }

  // 429 can be billing-tier OR pure traffic — we still hide the raw body
  // because many providers embed plan/quota language in 429 responses.
  if (statusCode === 429 || matchesAny(raw, RATE_LIMIT_PATTERNS)) {
    return {
      code: 'PROV-RATE-01',
      publicMessage: 'The selected model provider is rate limiting us right now (PROV-RATE-01). Retrying usually works, or try a different model.',
      privateDetail: raw,
      category: 'rate_limit',
      isRedacted: true,
    };
  }

  // Provider is down / overloaded — safe to mention without leaking.
  if (statusCode === 503 || statusCode === 529 || matchesAny(raw, CAPACITY_PATTERNS)) {
    return {
      code: 'PROV-CAP-01',
      publicMessage: 'The selected model provider is overloaded right now (PROV-CAP-01). Try again or pick a different model.',
      privateDetail: raw,
      category: 'capacity',
      isRedacted: true,
    };
  }

  // 401/403 without billing keywords — still redact, these are usually
  // misconfigured API keys on our side.
  if (statusCode === 401 || statusCode === 403) {
    return {
      code: 'PROV-AUTH-01',
      publicMessage: 'The selected model provider rejected the request (PROV-AUTH-01). Please try a different model while we look into it.',
      privateDetail: raw,
      category: 'auth',
      isRedacted: true,
    };
  }

  // Anything else — pass through but cap length so we don't dump multi-KB
  // stack traces to the client.
  return {
    code: 'PROV-GEN-01',
    publicMessage: truncate(raw, 300) || 'The model provider returned an unexpected error (PROV-GEN-01).',
    privateDetail: raw,
    category: 'generic',
    isRedacted: false,
  };
}

/**
 * True if the raw error string looks like something produced by our provider
 * error path (ProviderError messages, upstream API error bodies, etc.).
 * Used to skip classification for local errors that have nothing to do with
 * an upstream provider.
 */
export function looksLikeProviderError(err) {
  const raw = toRawString(err);
  if (!raw) return false;
  return /API\s+error\s+\d{3}/i.test(raw)
    || /provider\s*error/i.test(raw)
    || extractStatus(raw) !== null;
}

function toRawString(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message || String(err);
  try { return JSON.stringify(err); } catch { return String(err); }
}

function matchesAny(raw, patterns) {
  if (!raw) return false;
  for (const p of patterns) if (p.test(raw)) return true;
  return false;
}

function extractStatus(raw) {
  const m = raw?.match(/\b(4\d\d|5\d\d)\b/);
  return m ? parseInt(m[1], 10) : null;
}

function truncate(s, n) {
  if (!s) return '';
  return s.length > n ? s.slice(0, n) + '…' : s;
}
