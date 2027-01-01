// 紧急恢复卡打印：独立 iframe 文档，避免 @media print 隐藏全站导致的错位/裁切。
// 打印文档纯内联 CSS、零外部依赖，浅/深模式下均为白底黑字、A4 单页。

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const PRISM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="22" fill="#000"/><path d="M50 18 L80 50 L50 82 L20 50 Z" fill="none" stroke="#fff" stroke-width="6"/><path d="M50 18 V82 M20 50 H80" stroke="#fff" stroke-width="3" opacity=".65"/></svg>`;

export interface RecoveryCardData {
  origin: string;
  email: string;
  date: string;
  /** Extra handwriting rows (pro second-factor codes); empty in core. */
  extraRowsHtml?: string;
}

export function buildRecoveryCardHtml({ origin, email, date, extraRowsHtml = '' }: RecoveryCardData): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>FacetVault 紧急恢复卡</title>
<style>
  @page { size: A4; margin: 18mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: #fff; color: #000; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .card {
    border: 1.5px dashed #888; border-radius: 16px;
    padding: 40px 44px 36px; width: 100%;
    page-break-inside: avoid; break-inside: avoid;
  }
  .head { display: flex; align-items: center; gap: 14px; margin-bottom: 8px; }
  .head svg { flex: none; display: block; }
  h1 { font-size: 24px; font-weight: 700; line-height: 1.25; letter-spacing: .01em; }
  .sub { font-size: 13px; color: #444; margin-top: 3px; }
  .warn {
    margin: 22px 0 6px; padding: 12px 16px; border: 1px solid #bbb; border-radius: 12px;
    font-size: 13px; line-height: 1.7; color: #222;
  }
  dl { margin-top: 10px; }
  .row { padding: 16px 0 4px; }
  dt { font-size: 12px; color: #555; letter-spacing: .08em; margin-bottom: 6px; }
  dd { font-size: 16px; line-height: 1.5; word-break: break-all; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 15px; }
  .line { border-bottom: 1px solid #999; height: 44px; }
  .line + .line { margin-top: 10px; }
  .foot {
    margin-top: 30px; padding-top: 16px; border-top: 1px solid #ddd;
    font-size: 12.5px; line-height: 1.8; color: #444;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="head">
      ${PRISM_SVG}
      <div>
        <h1>FacetVault 紧急恢复卡</h1>
        <div class="sub">请离线保管，不要拍照上传</div>
      </div>
    </div>
    <div class="warn">零知识架构下，主密码是唯一根密钥。忘记主密码且没有这张恢复卡，将无法找回数据。打印后请亲手填写，并存放在安全的地方。</div>
    <dl>
      <div class="row"><dt>服务地址</dt><dd class="mono">${esc(origin)}</dd></div>
      <div class="row"><dt>登录邮箱</dt><dd class="mono">${esc(email)}</dd></div>
      <div class="row"><dt>主密码（手写）</dt><dd class="line"></dd><dd class="line"></dd></div>
      ${extraRowsHtml}
      <div class="row"><dt>填写日期</dt><dd>${esc(date)}</dd></div>
    </dl>
    <div class="foot">离线保管提示：请将本卡存放在家中保险柜等安全处，不要拍照、不要上传云盘、不要与设备放在一起。主密码或恢复信息变更后，请重新填写并销毁旧卡。</div>
  </div>
</body>
</html>`;
}

export function printRecoveryCard(data: RecoveryCardData): void {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  // Never a Tab stop: the invisible print frame must not trap focus.
  iframe.tabIndex = -1;
  iframe.setAttribute('inert', '');
  iframe.title = 'FacetVault 紧急恢复卡打印';
  // 不能用 display:none（部分浏览器会打印空白）；零尺寸 + 透明即可
  iframe.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
  document.body.appendChild(iframe);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    iframe.remove();
  };

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) { cleanup(); return; }

  win.addEventListener('afterprint', () => setTimeout(cleanup, 300));
  // 兜底：afterprint 未触发（如取消打印的个别浏览器）时最终清理
  setTimeout(cleanup, 60_000);

  doc.open();
  doc.write(buildRecoveryCardHtml(data));
  doc.close();

  const doPrint = () => {
    try {
      win.focus();
      win.print();
    } catch {
      cleanup();
    }
  };
  // 等独立文档完成一帧渲染再打印，避免空白/未排版
  if (typeof win.requestAnimationFrame === 'function') {
    win.requestAnimationFrame(() => win.requestAnimationFrame(doPrint));
  } else {
    setTimeout(doPrint, 100);
  }
}
