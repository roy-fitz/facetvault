// Web Crypto reference implementation per docs/02 §5 (do not simplify).
const enc = new TextEncoder();
const dec = new TextDecoder();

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
export async function deriveKeys(
  email: string, masterPassword: string, kdfSaltB64: string, iterations = 600000,
): Promise<{ kek: CryptoKey; authHash: string }> {
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(masterPassword), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = enc.encode(email.trim().toLowerCase() + ':' + kdfSaltB64);
  const kekBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, baseKey, 256);
  const kek = await crypto.subtle.importKey('raw', kekBits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const authBase = await crypto.subtle.importKey('raw', kekBits, 'PBKDF2', false, ['deriveBits']);
  const authBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(masterPassword), iterations: 100000 }, authBase, 256);
  return { kek, authHash: toBase64(new Uint8Array(authBits)) };
}
export async function generateDek(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
export async function wrapDek(dek: CryptoKey, kek: CryptoKey): Promise<{ encryptedDek: string; dekIv: string }> {
  const rawDek = new Uint8Array(await crypto.subtle.exportKey('raw', dek));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, rawDek));
  rawDek.fill(0);
  return { encryptedDek: toBase64(cipher), dekIv: toBase64(iv) };
}
export async function unwrapDek(encryptedDek: string, dekIv: string, kek: CryptoKey): Promise<CryptoKey> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(dekIv) as BufferSource }, kek, fromBase64(encryptedDek) as BufferSource);
  return crypto.subtle.importKey('raw', plain, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
export async function encryptEntity<T>(
  dek: CryptoKey, userId: string, entityType: string, recordId: string, payload: T,
): Promise<{ encryptedBlob: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode(`${userId}:${entityType}:${recordId}`);
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad }, dek, enc.encode(JSON.stringify(payload))));
  return { encryptedBlob: toBase64(cipher), iv: toBase64(iv) };
}
export async function decryptEntity<T>(
  dek: CryptoKey, userId: string, entityType: string, recordId: string, encryptedBlob: string, iv: string,
): Promise<T> {
  const aad = enc.encode(`${userId}:${entityType}:${recordId}`);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(iv) as BufferSource, additionalData: aad }, dek,
    fromBase64(encryptedBlob) as BufferSource);
  return JSON.parse(dec.decode(plain)) as T;
}
export function randomSaltB64(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(16)));
}
export function generatePassword(length = 20, opts = { upper: true, lower: true, digits: true, symbols: true, excludeAmbiguous: true }): string {
  let pool = '';
  if (opts.lower) pool += 'abcdefghijkmnpqrstuvwxyz';
  if (opts.upper) pool += 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  if (opts.digits) pool += '23456789';
  if (opts.symbols) pool += '!@#$%^&*()-_=+[]{}<>?';
  if (!opts.excludeAmbiguous) pool += '0O1lI';
  if (!pool) pool = 'abcdefghijkmnpqrstuvwxyz';
  const out: string[] = [];
  const rand = crypto.getRandomValues(new Uint32Array(length));
  for (let i = 0; i < length; i++) out.push(pool[rand[i] % pool.length]);
  return out.join('');
}
// Independent-password encrypted backup (AES-GCM + PBKDF2 600k)
export async function encryptBackup(plain: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const { kek } = await deriveKeys('backup@facetvault.local', password, toBase64(salt), 600000);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, enc.encode(plain)));
  return JSON.stringify({ format: 'facetvault-native-v1', encrypted: true,
    kdfSalt: toBase64(salt), iv: toBase64(iv), data: toBase64(cipher) });
}
export async function decryptBackup(fileText: string, password: string): Promise<string> {
  const j = JSON.parse(fileText);
  const { kek } = await deriveKeys('backup@facetvault.local', password, j.kdfSalt, 600000);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(j.iv) as BufferSource }, kek, fromBase64(j.data) as BufferSource);
  return dec.decode(plain);
}
