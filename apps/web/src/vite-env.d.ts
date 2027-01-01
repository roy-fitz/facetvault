/// <reference types="vite/client" />

/** Build-time edition constant injected by vite.config `define`
 *  (VITE_EDITION=demo|community|pro, default pro). Always compare it
 *  directly (`__FV_EDITION__ === 'pro'`) at mount/copy sites so the
 *  bundler can fold the branch and drop pro code from other editions. */
declare const __FV_EDITION__: 'demo' | 'community' | 'pro';

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_EDITION?: string;
  /** Demo top-capsule outbound links (demo edition only). */
  readonly VITE_OSS_REPO_URL?: string;
  readonly VITE_DEMO_OPEN_SOURCE_URL?: string;
  readonly VITE_PRO_SITE_URL?: string;
  readonly VITE_DEMO_FULL_EDITION_URL?: string;
}
