import { API_BASE_URL } from '../lib/env.js';
import { useAuthStore } from '../store/authStore.js';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Which refusal this is — the key into the catalog's `errors`. Absent on a bare HTTP failure. */
    public code?: string,
    public params?: Record<string, string | number>,
  ) {
    super(message);
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** For multipart uploads — when set, `body` is ignored and Content-Type is left for the
   * browser to set (with the correct multipart boundary). */
  formData?: FormData;
  skipAuth?: boolean;
}

async function rawFetch(path: string, options: RequestOptions = {}) {
  const { accessToken } = useAuthStore.getState();

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: {
      ...(options.formData ? {} : { 'Content-Type': 'application/json' }),
      ...(accessToken && !options.skipAuth ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: options.formData ?? (options.body ? JSON.stringify(options.body) : undefined),
  });

  return res;
}

let refreshPromise: Promise<boolean> | null = null;

/** False means the server refused. Anything else that goes wrong throws: it says nothing about the
 * session, so it must not sign anyone out. */
async function tryRefresh(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await rawFetch('/api/auth/refresh', { method: 'POST', skipAuth: true });
        if (res.status === 401) return false;
        if (!res.ok) throw new ApiError(res.status, 'Could not refresh the session');
        const data = await res.json();
        useAuthStore.getState().setSession(data.user, data.accessToken);
        return true;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let res = await rawFetch(path, options);

  if (res.status === 401 && !options.skipAuth) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      res = await rawFetch(path, options);
    }
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    if (res.status === 401) {
      useAuthStore.getState().clearSession();
    }
    throw new ApiError(res.status, body.error ?? 'Request failed', body.code, body.params);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}
