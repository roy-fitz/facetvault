import type { AccountPayload } from '@facetvault/shared';
import { emptyAccount } from './emptyAccount.js';

/** Clone template for "复制为新账号": keep service/url/status/custom-field keys,
 *  clear password, 2FA, account identity fields and history. */
export function cloneAccountPayload(p: AccountPayload): AccountPayload {
  return {
    ...emptyAccount(),
    service: p.service, serviceKey: p.serviceKey, url: p.url, statusId: p.statusId,
    customFields: (p.customFields ?? []).map((f) => ({ key: f.key, value: '', sensitive: f.sensitive })),
    iconOverride: p.iconOverride ? { ...p.iconOverride } : undefined,
  };
}
