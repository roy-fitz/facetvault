export interface Env {
  DB?: D1Database;
  JWT_SECRET: string;
  SERVER_ENCRYPTION_KEY: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_FORCE_OFF?: string; // 'true'|'1' emergency kill switch
  BOOTSTRAP_ADMIN_EMAIL?: string;
  APP_BASE_URL: string;
  COOKIE_SAME_SITE?: string; // 'Strict' (same-origin) | 'None' (pages.dev+workers.dev)
  /** Deployment edition. Unset/unknown = 'pro' (the live deployment is
   *  unchanged); 'community' = single-user self-hosted (see app.ts gating).
   *  There is no demo backend edition. */
  EDITION?: string; // 'pro' | 'community'
  /** 'true'|'1' rejects every non-GET/HEAD/OPTIONS request with
   *  503 { code: 'MAINTENANCE' } (read-only maintenance window). */
  MAINTENANCE_MODE?: string;
  /** Login lockout tuning. Defaults: 5 failed attempts lock for 60s;
   *  reaching twice the threshold locks for at least 15 minutes. */
  LOGIN_MAX_ATTEMPTS?: string;
  LOGIN_LOCKOUT_SECONDS?: string;
}

export type Edition = 'pro' | 'community';

/** Fail-safe to 'pro': only the exact value 'community' switches edition,
 *  so a typo can never silently disable pro routes on the live deployment. */
export function edition(env: Env): Edition {
  return env.EDITION?.trim().toLowerCase() === 'community' ? 'community' : 'pro';
}

export function maintenanceMode(env: Env): boolean {
  return env.MAINTENANCE_MODE === 'true' || env.MAINTENANCE_MODE === '1';
}
