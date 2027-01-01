// api() facade over the edition's ApiTransport. The demo branch is a
// direct __FV_EDITION__ comparison so DemoMemoryTransport (and its seed
// data) is eliminated from pro/community bundles, and HttpTransport is
// eliminated from demo (zero backend requests by construction).
import { ApiError, HttpTransport, type ApiTransport } from './transport.js';
import { DemoMemoryTransport } from './demoTransport.js';

export { ApiError };
export { API_BASE } from './transport.js';
export type { ApiTransport, ApiRequestOptions } from './transport.js';

const httpTransport = __FV_EDITION__ === 'demo' ? null : new HttpTransport();
export const demoTransport: DemoMemoryTransport | null =
  __FV_EDITION__ === 'demo' ? new DemoMemoryTransport() : null;
export const transport: ApiTransport = demoTransport ?? httpTransport!;

export const setAccessToken = (t: string | null) => transport.setAccessToken(t);
export const hasAccessToken = () => httpTransport?.hasAccessToken ?? false;
// Offline read-only mode: block every mutating call centrally (auth refresh /
// logout stay allowed so reconnect + local sign-out keep working).
let offlineMode = false;
export const setOfflineMode = (v: boolean) => { offlineMode = v; };
export const isOfflineMode = () => offlineMode;
export async function api<T = any>(path: string,
  opts: { method?: string; body?: any } = {}): Promise<T> {
  const method = (opts.method ?? 'GET').toUpperCase();
  if (offlineMode && method !== 'GET'
    && path !== '/auth/refresh' && path !== '/auth/logout')
    throw new ApiError('OFFLINE_READONLY', '离线只读模式：联网后可编辑', 0);
  return transport.request<T>(path, opts);
}
