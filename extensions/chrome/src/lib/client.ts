import { getSettings } from './storage';

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function request<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const { apiKey, apiBase } = await getSettings();
  if (!apiKey) throw new ApiError(401, 'no_api_key');
  const url = `${apiBase.replace(/\/$/, '')}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  let body: unknown = text;
  if (text) {
    try { body = JSON.parse(text); } catch { /* keep as text */ }
  }
  if (!res.ok) throw new ApiError(res.status, `http_${res.status}`, body);
  return body as T;
}

export async function ping(apiBase: string): Promise<{ ok: boolean; detail?: string }> {
  try {
    const res = await fetch(`${apiBase.replace(/\/$/, '')}/api/v1/chat/health`);
    return { ok: res.ok, detail: res.ok ? undefined : `http_${res.status}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'unknown' };
  }
}
