export class ApiError extends Error {
  constructor(message, { method, path, status, payload }) {
    super(message);
    this.name = "ApiError";
    this.method = method;
    this.path = path;
    this.status = status;
    this.payload = payload;
  }
}

function getErrorMessage(payload, fallback) {
  if (!payload) return fallback;
  if (typeof payload === "string" && payload.trim()) return payload.trim();
  if (typeof payload === "object" && typeof payload.error === "string" && payload.error.trim()) {
    return payload.error.trim();
  }
  return fallback;
}

async function readPayload(response) {
  const contentType = response.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    return response.json().catch(() => null);
  }

  return response.text().catch(() => "");
}

const API_PREFIX = "/api/v1/";

function isDotSegment(segment) {
  const decoded = segment.toLowerCase().replaceAll("%2e", ".");
  return decoded === "." || decoded === "..";
}

/**
 * Tools only ever call /api/v1. Arguments are interpolated into paths, and a
 * `..` segment would be normalized away by URL parsing, so an argument could
 * otherwise steer a request to another route on the same host — for the
 * hosted endpoint, a loopback-only one.
 */
function resolveApiUrl(baseUrl, path) {
  const pathname = String(path).split("?")[0];
  const safe = pathname.startsWith(API_PREFIX)
    && !pathname.includes("\\")
    && !pathname.split("/").some(isDotSegment);
  const base = new URL(`${baseUrl}/`);
  const url = safe ? new URL(path, base) : null;
  if (!url || url.origin !== base.origin || !url.pathname.startsWith(API_PREFIX)) {
    throw new Error(`Refusing to call ${pathname}: outside /api/v1`);
  }
  return url.toString();
}

export function createApiClient({ baseUrl, apiKey = null, accessToken = null, headers: extraHeaders = {} }) {
  function buildHeaders(body, { idempotencyKey } = {}) {
    const headers = {
      ...extraHeaders,
      accept: "application/json",
    };

    if (idempotencyKey) {
      headers["idempotency-key"] = idempotencyKey;
    }

    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }

    if (accessToken) {
      headers.authorization = `Bearer ${accessToken}`;
    } else if (apiKey) {
      headers["x-api-key"] = apiKey;
    }

    return headers;
  }

  async function request(method, path, body, options) {
    const url = resolveApiUrl(baseUrl, path);
    const response = await fetch(url, {
      method,
      headers: buildHeaders(body, options),
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const payload = await readPayload(response);
    if (!response.ok) {
      const fallback = `${method} ${path} failed with ${response.status}`;
      throw new ApiError(getErrorMessage(payload, fallback), {
        method,
        path,
        status: response.status,
        payload,
      });
    }

    return payload;
  }

  return {
    get(path) {
      return request("GET", path);
    },
    post(path, body, options) {
      return request("POST", path, body, options);
    },
    delete(path) {
      return request("DELETE", path);
    },
  };
}
