// @facetvault/core-crypto — zero-knowledge envelope crypto, pure
// TypeScript over WebCrypto (browser, Workers, Node >= 20). No deps.
//
// Wire compatibility: this is the canonical extraction of the scheme in
// apps/web/src/crypto (docs/02 §5). KDF salt composition, iteration
// counts, AES-256-GCM + AAD (`userId:entityType:recordId`) and the
// .fvbackup container are byte-for-byte the existing formats — do not
// "simplify" them or existing vaults/backups stop decrypting. Version
// bumps go through CRYPTO_VERSION / PAYLOAD_VERSION + migrateVaultPayload.
const enc = new TextEncoder();
const dec = new TextDecoder();

/** Envelope scheme version (DEK/KEK wrap + entity encryption). */
export const CRYPTO_VERSION = 1;
/** Plaintext payload schema version inside the envelope. */
export const PAYLOAD_VERSION = 1;
/** KDF scheme version (PBKDF2-HMAC-SHA256, salt = email:kdfSalt). */
export const KDF_VERSION = 1;
export const DEFAULT_KDF_ITERATIONS = 600_000;
const AUTH_HASH_ITERATIONS = 100_000;

// ---------------------------------------------------------------- base64
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export function randomSaltB64(bytes = 16): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(bytes)));
}

// ------------------------------------------------------------------- KDF
export interface DerivedKeys {
  /** Key-encryption key: wraps/unwraps the vault DEK. Never leaves device. */
  kek: CryptoKey;
  /** Server-side auth verifier input (base64). Derived from KEK bits so
   *  the master password itself is never sent. */
  authHash: string;
  kdfVersion: number;
  iterations: number;
}

/**
 * PBKDF2-HMAC-SHA256 master-password KDF (kdfVersion 1).
 * Salt is `lower(email) + ':' + kdfSaltB64` — the email binds the KEK to
 * the account, the random per-user salt defeats cross-user precompute.
 */
export async function deriveKeys(
  email: string,
  masterPassword: string,
  kdfSaltB64: string,
  iterations = DEFAULT_KDF_ITERATIONS,
): Promise<DerivedKeys> {
  const baseKey = await crypto.subtle.importKey(
    'raw', enc.encode(masterPassword), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = enc.encode(email.trim().toLowerCase() + ':' + kdfSaltB64);
  const kekBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, baseKey, 256);
  const kek = await crypto.subtle.importKey(
    'raw', kekBits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const authBase = await crypto.subtle.importKey('raw', kekBits, 'PBKDF2', false, ['deriveBits']);
  const authBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(masterPassword), iterations: AUTH_HASH_ITERATIONS },
    authBase, 256);
  return { kek, authHash: toBase64(new Uint8Array(authBits)), kdfVersion: KDF_VERSION, iterations };
}

// ------------------------------------------------------- DEK/KEK envelope
export async function generateDek(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export interface WrappedDek {
  encryptedDek: string;
  dekIv: string;
  cryptoVersion: number;
}

/** Wrap (encrypt) the raw DEK under the KEK. Raw bytes are zeroed after. */
export async function wrapDek(dek: CryptoKey, kek: CryptoKey): Promise<WrappedDek> {
  const rawDek = new Uint8Array(await crypto.subtle.exportKey('raw', dek));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const cipher = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, rawDek));
    return { encryptedDek: toBase64(cipher), dekIv: toBase64(iv), cryptoVersion: CRYPTO_VERSION };
  } finally {
    rawDek.fill(0);
  }
}

/** Unwrap the DEK. Rejects (OperationError) on wrong KEK / tampering. */
export async function unwrapDek(
  encryptedDek: string, dekIv: string, kek: CryptoKey,
): Promise<CryptoKey> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(dekIv) as BufferSource },
    kek, fromBase64(encryptedDek) as BufferSource);
  return crypto.subtle.importKey('raw', plain, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

// ---------------------------------------------------------- entity envelope
export interface VaultEnvelope {
  cryptoVersion: number;
  payloadVersion: number;
  iv: string;
  encryptedBlob: string;
}

function aad(userId: string, entityType: string, recordId: string): Uint8Array {
  return enc.encode(`${userId}:${entityType}:${recordId}`);
}

/** Encrypt one vault entity payload under the DEK, AAD-bound to its row. */
export async function encryptEntity<T>(
  dek: CryptoKey, userId: string, entityType: string, recordId: string, payload: T,
): Promise<{ encryptedBlob: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(userId, entityType, recordId) as BufferSource },
    dek, enc.encode(JSON.stringify(payload))));
  return { encryptedBlob: toBase64(cipher), iv: toBase64(iv) };
}

export async function decryptEntity<T>(
  dek: CryptoKey, userId: string, entityType: string, recordId: string,
  encryptedBlob: string, iv: string,
): Promise<T> {
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM', iv: fromBase64(iv) as BufferSource,
      additionalData: aad(userId, entityType, recordId) as BufferSource,
    },
    dek, fromBase64(encryptedBlob) as BufferSource);
  return JSON.parse(dec.decode(plain)) as T;
}

/** encryptEntity + version stamps, as stored on vault rows. */
export async function encryptEnvelope<T>(
  dek: CryptoKey, userId: string, entityType: string, recordId: string, payload: T,
): Promise<VaultEnvelope> {
  const { encryptedBlob, iv } = await encryptEntity(dek, userId, entityType, recordId, payload);
  return { cryptoVersion: CRYPTO_VERSION, payloadVersion: PAYLOAD_VERSION, iv, encryptedBlob };
}

/** Decrypt an envelope and migrate its payload to PAYLOAD_VERSION. */
export async function decryptEnvelope<T extends Record<string, unknown>>(
  dek: CryptoKey, userId: string, entityType: string, recordId: string,
  envelope: VaultEnvelope, kind?: VaultPayloadKind,
): Promise<T> {
  if (envelope.cryptoVersion > CRYPTO_VERSION) {
    throw new Error(
      `unsupported cryptoVersion ${envelope.cryptoVersion} (this build supports <= ${CRYPTO_VERSION})`);
  }
  const payload = await decryptEntity<Record<string, unknown>>(
    dek, userId, entityType, recordId, envelope.encryptedBlob, envelope.iv);
  return migrateVaultPayload(payload, envelope.payloadVersion ?? 0, kind) as T;
}

// -------------------------------------------------------- payload migration
export type VaultPayloadKind = 'account' | 'identity' | 'asset';

type Migrator = (payload: Record<string, unknown>, kind?: VaultPayloadKind) => Record<string, unknown>;

/** Stepwise migrators keyed by the version they upgrade FROM. */
const MIGRATORS: Record<number, Migrator> = {
  // v0 (pre-versioning rows / early backups) -> v1: stamp schemaVersion
  // and fill the optional fields v1 readers expect, never overwriting.
  0: (p, kind) => {
    const out: Record<string, unknown> = { ...p, schemaVersion: 1 };
    if (kind === 'account') {
      out.pinned ??= false;
      out.passwordHistory ??= [];
      out.customFields ??= [];
    } else if (kind === 'identity') {
      out.tags ??= [];
    } else if (kind === 'asset') {
      out.customFields ??= [];
      out.expiresAt ??= null;
    }
    return out;
  },
};

/**
 * Migrate a decrypted vault payload from `fromVersion` to the current
 * PAYLOAD_VERSION. Pure and total for old versions; throws on payloads
 * from the future so an old client never silently mangles new data.
 */
export function migrateVaultPayload(
  payload: Record<string, unknown>,
  fromVersion: number,
  kind?: VaultPayloadKind,
  toVersion: number = PAYLOAD_VERSION,
): Record<string, unknown> {
  if (!Number.isInteger(fromVersion) || fromVersion < 0) {
    throw new Error(`invalid payloadVersion ${fromVersion}`);
  }
  if (fromVersion > toVersion) {
    throw new Error(
      `payloadVersion ${fromVersion} is newer than supported ${toVersion}; upgrade the client`);
  }
  let current = payload;
  for (let v = fromVersion; v < toVersion; v++) {
    const step = MIGRATORS[v];
    if (!step) throw new Error(`no payload migrator from version ${v}`);
    current = step(current, kind);
  }
  return current;
}

// ------------------------------------------------------------- .fvbackup
/** On-disk encrypted backup container (independent backup password). */
export const FVBACKUP_FORMAT = 'facetvault-native-v1';
const BACKUP_IDENTITY = 'backup@facetvault.local';

export interface FvBackupHeader {
  format: string;
  encrypted: true;
  kdfSalt: string;
  /** Absent in early backups; those used DEFAULT_KDF_ITERATIONS. */
  kdfIterations?: number;
  iv: string;
}
export interface FvBackupFile extends FvBackupHeader {
  data: string;
}

export class FvBackupError extends Error {}

/** Parse + validate the container without decrypting (header check). */
export function parseFvBackup(text: string): FvBackupFile {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new FvBackupError('not a .fvbackup file (invalid JSON)');
  }
  const o = j as Partial<FvBackupFile> | null;
  if (!o || o.format !== FVBACKUP_FORMAT || o.encrypted !== true
    || typeof o.kdfSalt !== 'string' || typeof o.iv !== 'string' || typeof o.data !== 'string') {
    throw new FvBackupError('not an encrypted FacetVault backup (bad header)');
  }
  return o as FvBackupFile;
}

/** Encrypt plaintext (usually the native-backup JSON) into .fvbackup text. */
export async function encodeFvBackup(
  plain: string, password: string, iterations = DEFAULT_KDF_ITERATIONS,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const { kek } = await deriveKeys(BACKUP_IDENTITY, password, toBase64(salt), iterations);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, enc.encode(plain)));
  const file: FvBackupFile = {
    format: FVBACKUP_FORMAT, encrypted: true,
    kdfSalt: toBase64(salt), kdfIterations: iterations,
    iv: toBase64(iv), data: toBase64(cipher),
  };
  return JSON.stringify(file);
}

/** Decrypt .fvbackup text. Wrong password / tampering rejects. */
export async function decodeFvBackup(text: string, password: string): Promise<string> {
  const j = parseFvBackup(text);
  const { kek } = await deriveKeys(
    BACKUP_IDENTITY, password, j.kdfSalt, j.kdfIterations ?? DEFAULT_KDF_ITERATIONS);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(j.iv) as BufferSource },
      kek, fromBase64(j.data) as BufferSource);
  } catch {
    throw new FvBackupError('backup decryption failed (wrong password or corrupted file)');
  }
  return dec.decode(plain);
}
