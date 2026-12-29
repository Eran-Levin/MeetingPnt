import { useAuthStore } from '../store/authStore';
import { secureStore } from '../services/secureStore';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL as string;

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
   * runtime to set (with the correct multipart boundary). */
  formData?: FormData;
  skipAuth?: boolean;
}

async function rawFetch(path: string, options: RequestOptions = {}) {
  const { accessToken } = useAuthStore.getState();

  return fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.formData ? {} : { 'Content-Type': 'application/json' }),
      ...(accessToken && !options.skipAuth ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: options.formData ?? (options.body ? JSON.stringify(options.body) : undefined),
  });
}

let refreshPromise: Promise<boolean> | null = null;

/** False means the server refused. Anything else that goes wrong throws: it says nothing about the
 * session, and signing out over it would strand someone who has merely lost signal. */
async function tryRefresh(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const storedRefreshToken = await secureStore.getRefreshToken();
        if (!storedRefreshToken) return false;

        const res = await rawFetch('/api/auth/refresh', {
          method: 'POST',
          body: { refreshToken: storedRefreshToken },
          skipAuth: true,
        });
        if (res.status === 401) return false;
        if (!res.ok) throw new ApiError(res.status, 'Could not refresh the session');

        const data = await res.json();
        useAuthStore.getState().setSession(data.user, data.accessToken);
        await secureStore.setRefreshToken(data.refreshToken);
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
      await secureStore.clearRefreshToken();
    }
    throw new ApiError(res.status, body.error ?? 'Request failed', body.code, body.params);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}
