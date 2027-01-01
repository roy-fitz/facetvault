// Local-only QR decoding for 2FA enrollment. Images never leave the device:
// BarcodeDetector (native) first, jsQR (Apache-2.0) as fallback.

/** Extract an otpauth:// URI (or bare Base32 secret) from decoded QR text. */
export function extractTotpFromQrText(text: string): string | null {
  const t = text.trim();
  if (/^otpauth:\/\//i.test(t)) {
    try {
      const u = new URL(t);
      if (u.searchParams.get('secret')) return t;
    } catch { /* fall through */ }
    return null;
  }
  const compact = t.replace(/[\s-]/g, '').toUpperCase();
  if (/^[A-Z2-7]{16,}={0,6}$/.test(compact)) return compact;
  return null;
}

async function decodeWithBarcodeDetector(bitmap: ImageBitmap): Promise<string | null> {
  const BD = (window as any).BarcodeDetector;
  if (!BD) return null;
  try {
    const detector = new BD({ formats: ['qr_code'] });
    const codes = await detector.detect(bitmap);
    return codes?.[0]?.rawValue ?? null;
  } catch { return null; }
}

async function decodeWithJsQr(bitmap: ImageBitmap): Promise<string | null> {
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const { default: jsQR } = await import('jsqr');
  const code = jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' });
  return code?.data ?? null;
}

/** Decode a QR image File/Blob locally; returns otpauth URI / secret or null. */
export async function decodeTotpQrImage(file: Blob): Promise<string | null> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { return null; }
  try {
    const raw = (await decodeWithBarcodeDetector(bitmap)) ?? (await decodeWithJsQr(bitmap));
    return raw ? extractTotpFromQrText(raw) : null;
  } finally { bitmap.close?.(); }
}
