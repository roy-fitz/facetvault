import type { AccountPayload } from '@facetvault/shared';

// Kept out of importers/index.ts so lightweight callers (account form, clone)
// don't pull papaparse into the first-screen bundle.
export const emptyAccount = (): AccountPayload => ({
  schemaVersion: 1, service: '', serviceKey: '', url: '', account: '', password: '',
  platformId: '', username: '', totpSecret: '', totpRecoveryCodes: '', recoveryEmail: '',
  statusId: 'active', notes: '', pinned: false, passwordHistory: [], customFields: [],
});
