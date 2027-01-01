// Edition registry: the single source of truth for what each build
// edition (demo | community | pro) exposes. VITE_EDITION is folded to
// the __FV_EDITION__ literal at build time (vite.config `define`), so
// pro-only pages/copy guarded by direct `__FV_EDITION__ === 'pro'`
// comparisons are dead-code-eliminated from demo/community bundles —
// their chunks (Admin/Billing/Tickets) are never emitted there.
//
// Rule for call sites: mount pro UI / emit pro copy only behind a
// direct __FV_EDITION__ comparison (not via `features.*`), otherwise
// the strings survive tree-shaking. `features` is for logic that has
// no copy attached (transport choice, effect guards).
//
// Pro pages live in src/pro/ and are exposed only through the marked
// block at the bottom of this file. The community export deletes
// src/pro/ and rewrites that block to null components, so core code
// compiles unchanged with no pro code in the tree.
export type Edition = 'demo' | 'community' | 'pro';

export const EDITION: Edition =
  typeof __FV_EDITION__ !== 'undefined' ? __FV_EDITION__ : 'pro';
export const IS_DEMO = EDITION === 'demo';
export const IS_COMMUNITY = EDITION === 'community';
export const IS_PRO = EDITION === 'pro';

export interface EditionFeatures {
  /** Real backend over HTTP (demo runs fully in-memory, zero requests). */
  backend: boolean;
  /** Login / lock screens (demo auto-unlocks the seeded vault). */
  auth: boolean;
  /** Self-service registration + invite/activation flows. */
  register: boolean;
  /** Single-user first-run initialization (/auth/setup). */
  setup: boolean;
  /** Admin console (role-gated further at runtime). */
  admin: boolean;
  billing: boolean;
  tickets: boolean;
  notifications: boolean;
  /** Burn-after-reading share links. */
  share: boolean;
  /** Platform second factor (pro-only; generic name so core code and
   *  the community export carry no pro security identifiers). */
  secondFactor: boolean;
  /** Device quick-unlock (pro-only). */
  deviceUnlock: boolean;
  /** Plan quotas / upgrade prompts. */
  quota: boolean;
  /** Recovery-key settings entry (pro-only). */
  recoveryReset: boolean;
}

export const FEATURES: Record<Edition, EditionFeatures> = {
  demo: {
    backend: false, auth: false, register: false, setup: false,
    admin: false, billing: false, tickets: false, notifications: false,
    share: false, secondFactor: false, deviceUnlock: false, quota: false,
    recoveryReset: false,
  },
  community: {
    backend: true, auth: true, register: false, setup: true,
    admin: false, billing: false, tickets: false, notifications: false,
    share: false, secondFactor: false, deviceUnlock: false, quota: false,
    recoveryReset: false,
  },
  pro: {
    backend: true, auth: true, register: true, setup: false,
    admin: true, billing: true, tickets: true, notifications: true,
    share: true, secondFactor: true, deviceUnlock: true, quota: true,
    recoveryReset: true,
  },
};
export const features: EditionFeatures = FEATURES[EDITION];

/** RBAC tiers, ascending. 'admin' is the pre-RBAC legacy value and is
 *  treated as super_admin everywhere (the API no longer emits it). */
export type Role = 'user' | 'support' | 'ops_admin' | 'super_admin' | 'admin';
export function roleRank(role: string | null | undefined): number {
  switch (role) {
    case 'super_admin': case 'admin': return 3;
    case 'ops_admin': return 2;
    case 'support': return 1;
    default: return 0;
  }
}
export const isStaff = (role: string | null | undefined) => roleRank(role) >= 1;
export const isOps = (role: string | null | undefined) => roleRank(role) >= 2;
export const isSuper = (role: string | null | undefined) => roleRank(role) >= 3;

/** Admin console sections a role may open. support = tickets only;
 *  ops = users/invites/notify/tickets/codes(view+void)/audit, but no
 *  system settings, no plan management, no code generation; super = all. */
export type AdminSection =
  | 'users' | 'invites' | 'notify' | 'tickets' | 'codes' | 'audit'
  | 'plans' | 'settings';
export function adminSections(role: string | null | undefined): AdminSection[] {
  if (isSuper(role))
    return ['users', 'invites', 'notify', 'tickets', 'codes', 'audit', 'plans', 'settings'];
  if (isOps(role))
    return ['users', 'invites', 'notify', 'tickets', 'codes', 'audit'];
  if (isStaff(role)) return ['tickets'];
  return [];
}
export const canGenerateCodes = (role: string | null | undefined) => isSuper(role);

// __FV_PRO_PAGES_START__
// Community export: pro pages do not exist in this tree.
import type { ComponentType } from 'react';
import type { AccountPayload } from '@facetvault/shared';

export const AdminPage: ComponentType | null = null;
export const BillingPage: ComponentType | null = null;
export const TicketsPage: ComponentType | null = null;
export const SharePage: ComponentType<{ theme: 'light' | 'dark'; onToggleTheme: () => void }> | null = null;
export const ShareModal: ComponentType<{
  account: AccountPayload; accountId?: string; open: boolean; onClose: () => void;
}> | null = null;
export const ShareEntryGate: ComponentType<{ children: ReactNode }> | null = null;
import type { ReactNode } from 'react';
export const LoginChallengeStep: ComponentType<{
  data: any; kek: CryptoKey;
  onDone: (data: any, kek: CryptoKey) => Promise<void>; onCancel: () => void;
}> | null = null;
export const AltResetEntry: ComponentType<{ onClick: () => void }> | null = null;
export const AltResetForm: ComponentType<{
  initialEmail: string; onDone: (message: string) => void; onCancel: () => void;
}> | null = null;
export const QuickUnlock: ComponentType<{
  user: { id: string; email: string }; onError: (message: string) => void;
  onAvailable?: (available: boolean) => void;
}> | null = null;
export const SecurityRowsTop: ComponentType | null = null;
export const SecurityRowAltReset: ComponentType | null = null;
export const VaultSecurityGate: ComponentType<{
  children: ReactNode; fallback: ReactNode;
}> | null = null;
export const proAuditLabels: Record<string, string> | null = null;
export interface ProSecurityCopy {
  onboardingStep: string;
  passwordChangedToast: string;
  auditIntro: string;
  recoveryCardWithCodes: string;
  recoveryCardCodeNote: string;
  recoveryCardExtraRowsHtml: string;
}
export const proSecurityCopy: ProSecurityCopy | null = null;
export const RecoveryCardExtraRow: ComponentType | null = null;
export const StorageCard: ComponentType | null = null;
export const StorageStatusBanner: ComponentType<{ replace?: boolean }> | null = null;
export const SharedVaultsNav: ComponentType<{ active: boolean }> | null = null;
export const SharedVaultsPage: ComponentType | null = null;
// __FV_PRO_PAGES_END__
