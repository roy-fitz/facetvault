// ApiTransport: the seam between the web UI and its data source.
// pro/community talk HTTP to the real API; demo runs entirely against
// DemoMemoryTransport (zero backend requests). lib/api.ts owns the
// singleton and the offline-readonly gate; transports only move bytes.
export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

export interface ApiRequestOptions { method?: string; body?: any }

export interface ApiTransport {
  readonly kind: 'http' | 'demo-memory';
  request<T = any>(path: string, opts?: ApiRequestOptions): Promise<T>;
  setAccessToken(token: string | null): void;
}

export const API_BASE = ((import.meta as any).env?.VITE_API_BASE_URL ?? '')
  .replace(/\/$/, '');

/** Real backend transport: cookie refresh + bearer access token. */
export class HttpTransport implements ApiTransport {
  readonly kind = 'http' as const;
  private accessToken: string | null = null;
  setAccessToken(token: string | null) { this.accessToken = token; }
  get hasAccessToken() { return !!this.accessToken; }

  async request<T = any>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
    const res = await fetch(`${API_BASE}/api/v1${path}`, {
      method: opts.method ?? 'GET', credentials: 'include',
      headers: { 'Content-Type': 'application/json',
        ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.ok === false)
      throw new ApiError(json?.error?.code ?? 'UNKNOWN',
        json?.error?.message ?? `请求失败 (${res.status})`, res.status);
    return json.data as T;
  }
}
