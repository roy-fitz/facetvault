// Full shared API: zod-free core + zod request schemas (api side).
// Web imports resolve to ./core.ts via vite alias / tsconfig paths;
// the public API of this entry is unchanged.
import { z } from 'zod';

export * from './core.js';

const b64 = z.string().min(1).max(200000);
export const blobSchema = z.string().min(1).max(65536 * 2); // base64 of <=64KB checked server-side by length
export const emailSchema = z.string().email().max(254).transform((s) => s.trim().toLowerCase());
export const registerSchema = z.object({
  email: emailSchema, username: z.string().trim().min(3).max(24), authHash: b64, kdfSalt: b64, kdfIterations: z.number().int().min(100000).max(2000000),
  encryptedDek: b64, dekIv: b64, turnstileToken: z.string().optional(),
  inviteCode: z.string().max(128).optional(), inviteToken: z.string().max(256).optional(),
});
export const loginSchema = z.object({
  email: emailSchema, authHash: b64, turnstileToken: z.string().optional(),
});
export const createAccountSchema = z.object({
  id: z.string().uuid(), encryptedBlob: blobSchema, iv: b64,
  identityIds: z.array(z.string().uuid()).max(50).optional(),
});
export const updateRecordSchema = z.object({
  encryptedBlob: blobSchema, iv: b64, expectedVersion: z.number().int().min(1),
});
export const batchAccountsSchema = z.object({
  action: z.enum(['create', 'update']),
  items: z.array(z.object({
    id: z.string().uuid(), encryptedBlob: blobSchema, iv: b64,
    expectedVersion: z.number().int().min(1).optional(),
    identityIds: z.array(z.string().uuid()).max(50).optional(),
  })).min(1).max(50),
});
