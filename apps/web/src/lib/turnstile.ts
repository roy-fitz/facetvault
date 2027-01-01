// Turnstile 脚本加载：index.html 静态标签声明（官方写法，render=explicit，
// 无 onload 参数），组件挂载时轮询等待 window.turnstile（最多 8 秒）。
// 不默认动态注入——iOS Safari 对动态跨域脚本偶发 script onerror
// （load-failed-dynamic）。静态加载失败进入失败态，由用户点「重试」：
// 先移除 DOM 中所有 challenges.cloudflare.com/turnstile script 节点，
// 再以 ?_retry=时间戳 重新注入，避免浏览器复用失败缓存，形成死循环。
// CSP 已放行 script-src/frame-src https://challenges.cloudflare.com
// （public/_headers 与 public/_worker.js）；Workbox runtimeCaching 为空、
// 只 precache 同源文件，绝不拦截外部域名 challenges.cloudflare.com。
export const TURNSTILE_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type Env = { win?: any; doc?: any; timeoutMs?: number; pollMs?: number };

export function removeTurnstileScripts(doc: any = document): number {
  const nodes = doc.querySelectorAll(
    'script[src*="challenges.cloudflare.com/turnstile"]');
  nodes.forEach((s: any) => s.remove());
  return nodes.length;
}

export function loadTurnstile(opts: Env & { retry?: boolean } = {}): Promise<any> {
  const win = opts.win ?? window;
  const doc = opts.doc ?? document;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const pollMs = opts.pollMs ?? 100;
  if (win.turnstile) return Promise.resolve(win.turnstile);
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let settled = false;
    const done = () => {
      if (settled) return; settled = true;
      clearInterval(poll); resolve(win.turnstile);
    };
    const fail = (code: string) => {
      if (settled) return; settled = true;
      clearInterval(poll); reject(new Error(code));
    };
    const poll = setInterval(() => {
      if (win.turnstile) done();
      else if (Date.now() - started > timeoutMs)
        fail(opts.retry ? 'load-failed-retry' : 'load-failed-static');
    }, pollMs);
    if (opts.retry) {
      // 重试：清掉所有旧 Turnstile script（含静态标签与上次重试注入），
      // 带 _retry 时间戳重新注入，绕开失败缓存。
      removeTurnstileScripts(doc);
      const s = doc.createElement('script');
      s.src = `${TURNSTILE_SRC}&_retry=${Date.now()}`;
      s.async = true; s.defer = true;
      s.onerror = () => { if (!win.turnstile) fail('load-failed-retry'); };
      doc.head.appendChild(s);
    } else {
      // 静态阶段：只轮询等待；静态标签若还在加载，error 事件可提前失败，
      // 不自动动态注入，避免 load-failed-dynamic 误报与重复注入冲突。
      doc.querySelector?.(
        'script[src*="challenges.cloudflare.com/turnstile"]')
        ?.addEventListener?.('error', () => {
          if (!win.turnstile) fail('load-failed-static');
        }, { once: true });
    }
  });
}
