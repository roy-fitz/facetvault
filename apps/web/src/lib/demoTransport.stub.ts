// Build-time stub swapped in for non-demo editions (vite.config
// fv-edition-stub): keeps demo seed data out of pro/community bundles.
export class DemoMemoryTransport {
  constructor() { throw new Error('demo transport unavailable in this edition'); }
  setAccessToken(_t: string | null) {}
  async request<T = any>(): Promise<T> { throw new Error('demo only'); }
  async reset(): Promise<any> { throw new Error('demo only'); }
}
export const DEMO_USER_ID = '';
export const DEMO_MASTER_PASSWORD = '';
