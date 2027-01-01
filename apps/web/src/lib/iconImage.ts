// Local custom-icon processing: any uploaded image (PNG/JPG/WebP/SVG/ICO)
// is rasterised in the browser to a small square data URL. Raw SVG markup
// is never stored — it is drawn to canvas and re-encoded as WebP/PNG, so
// no script-bearing markup can ride along in the encrypted payload.
export const MAX_ICON_BYTES = 20 * 1024;
export const MAX_ICON_INPUT_BYTES = 4 * 1024 * 1024;
const ACCEPTED = /\.(png|jpe?g|webp|svg|ico)$/i;

/** Only raster data URLs we produced ourselves are ever rendered. */
export function isSafeIconDataUrl(v: unknown): v is string {
  return typeof v === 'string'
    && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)
    && v.length <= MAX_ICON_BYTES * 1.4;
}

export function dataUrlBytes(dataUrl: string): number {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Math.floor((b64.length * 3) / 4);
}

/** Normalise a user-typed domain for favicon lookup ('' when invalid). */
export function normalizeIconDomain(input: string): string {
  const raw = (input || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(raw)
    ? raw : '';
}

async function loadBitmap(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file);
  } catch {
    // ICO (and some SVG) decode via <img> where createImageBitmap refuses.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

/** Rasterise an uploaded icon file to a <=20KB square data URL (96px,
 *  stepping down if needed). Throws with a user-facing message. */
export async function fileToIconDataUrl(file: File): Promise<string> {
  if (!ACCEPTED.test(file.name) && !file.type.startsWith('image/'))
    throw new Error('仅支持 PNG / JPG / WebP / SVG / ICO 图片');
  if (file.size > MAX_ICON_INPUT_BYTES)
    throw new Error('图片太大了，请选择 4MB 以内的图标文件');
  let bmp: ImageBitmap | HTMLImageElement;
  try {
    bmp = await loadBitmap(file);
  } catch {
    throw new Error('无法读取这张图片，ICO 若失败可先转成 PNG 再上传');
  }
  const sw = 'width' in bmp ? bmp.width : 0;
  const sh = 'height' in bmp ? bmp.height : 0;
  if (!sw || !sh) throw new Error('无法读取这张图片的尺寸');
  for (const size of [96, 72, 56, 40]) {
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前浏览器不支持 Canvas 图标处理');
    const scale = Math.min(size / sw, size / sh);
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp as CanvasImageSource, (size - w) / 2, (size - h) / 2, w, h);
    for (const [type, quality] of [['image/webp', 0.85], ['image/webp', 0.6], ['image/png', undefined]] as const) {
      const url = canvas.toDataURL(type, quality);
      if (url.startsWith(`data:${type}`) && dataUrlBytes(url) <= MAX_ICON_BYTES)
        return url;
    }
  }
  throw new Error('图标压缩后仍超过 20KB，请换一张更简单的图片');
}
