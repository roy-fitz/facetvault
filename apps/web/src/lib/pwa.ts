// PWA 更新闭环：vite-plugin-pwa 的 autoUpdate 只生成裸 register 脚本，
// 从不主动查更新、新版接管后也不刷新开着的页面——部署后旧界面会一直停留。
// 这里手动注册：切回前台 + 每小时查一次更新；新版接管后只发事件，
// 由 PwaUpdateCapsule 弹出「发现新版本」胶囊，用户点「立即刷新」才刷新，
// 绝不无声强刷打断正在填写的表单。关闭后本会话不再弹，下一版再弹。

export const PWA_UPDATE_EVENT = 'fv-pwa-update-ready';

let generation = 0;
let ready = false;

/** Current update generation (0 = no update yet this session). */
export function pwaUpdateGeneration() {
  return ready ? generation : 0;
}

function announceUpdate() {
  generation += 1;
  ready = true;
  dispatchEvent(new CustomEvent(PWA_UPDATE_EVENT, { detail: { generation } }));
}

export function initPwaUpdates() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // 首次安装不算更新
    announceUpdate();
  });

  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      // A worker already waiting from a previous visit counts as an update.
      if (hadController && reg.waiting) announceUpdate();
      const check = () => { reg.update().catch(() => {}); };
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
      setInterval(check, 60 * 60 * 1000);
    } catch { /* 注册失败不影响使用 */ }
  });
}
