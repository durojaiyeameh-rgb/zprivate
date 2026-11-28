/**
 * Thin API client. Cookie sessions (credentials: 'include'), unified error envelope, timeouts.
 * Never stores tokens in JS-accessible storage.
 */
export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? '';

/** CSRF token is held in memory only (never in storage). It is returned by login and by GET /auth/session. */
let csrfToken: string | null = null;
export const setCsrfToken = (t: string | null) => { csrfToken = t; };

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export class NetworkError extends Error {
  constructor(message = 'Network unavailable') {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = 10_000, ...rest } = init;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      ...rest,
      credentials: 'include',
      signal: ctrl.signal,
      headers: {
        Accept: 'application/json',
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        ...(csrfToken && (rest.method ?? 'GET').toUpperCase() !== 'GET' ? { 'x-csrf-token': csrfToken } : {}),
        ...rest.headers,
      },
    });
  } catch {
    throw new NetworkError();
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  const body = text ? safeJson(text) : undefined;
  if (!res.ok) {
    const e = (body as { error?: { code?: string; message?: string; requestId?: string; details?: unknown } } | undefined)?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? 'Request failed', e?.requestId, e?.details);
  }
  return body as T;
}

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}

/** Raw binary upload (PUT). Same cookie + CSRF rules as api(); the browser sets the length. */
export async function apiUpload<T>(path: string, file: Blob, mimeType: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method: 'PUT', body: file, credentials: 'include',
      headers: { Accept: 'application/json', 'Content-Type': mimeType, ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}) },
    });
  } catch {
    throw new NetworkError();
  }
  const text = await res.text();
  const body = text ? safeJson(text) : undefined;
  if (!res.ok) {
    const e = (body as { error?: { code?: string; message?: string; requestId?: string } } | undefined)?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? 'Upload failed', e?.requestId);
  }
  return body as T;
}
