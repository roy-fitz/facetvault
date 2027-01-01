import type { AccountPayload } from '@facetvault/shared';
import type { Decrypted } from '../stores/vault.js';

export type SortMode = 'pinned_recent' | 'service_az' | 'risk_first' | 'created';
export const SORT_LABELS: Record<SortMode, string> = {
  pinned_recent: '置顶与最近修改',
  service_az: '服务名 A-Z',
  risk_first: '风控/封禁优先',
  created: '创建时间',
};
const byService = (a: Decrypted<AccountPayload>, b: Decrypted<AccountPayload>) =>
  a.payload.service.localeCompare(b.payload.service)
  || a.payload.account.localeCompare(b.payload.account);
const riskRank = (a: Decrypted<AccountPayload>) =>
  a.payload.statusId === 'banned' ? 0 : a.payload.statusId === 'restricted' ? 1 : 2;

export function sortAccounts(
  list: Decrypted<AccountPayload>[], mode: SortMode,
): Decrypted<AccountPayload>[] {
  const out = [...list];
  switch (mode) {
    case 'service_az':
      return out.sort(byService);
    case 'risk_first':
      return out.sort((a, b) => riskRank(a) - riskRank(b)
        || Number(!!b.payload.pinned) - Number(!!a.payload.pinned)
        || (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || byService(a, b));
    case 'created':
      return out.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || byService(a, b));
    default: // pinned_recent
      return out.sort((a, b) => Number(!!b.payload.pinned) - Number(!!a.payload.pinned)
        || (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || byService(a, b));
  }
}
