import { encryptBackup } from '../crypto/index.js';

/**
 * Single-file offline emergency kit generator.
 *
 * Encrypts the plaintext native backup with the exact same parameters as
 * the encrypted backup file (see encryptBackup: PBKDF2 600k, salt identity
 * 'backup@facetvault.local', AES-GCM) and embeds the ciphertext into a
 * fully self-contained HTML page: inline CSS + vanilla JS, zero external
 * resources, no network access. The page decrypts locally with WebCrypto
 * after the user types the backup password, then renders accounts /
 * identities / assets with search and live TOTP codes.
 *
 * Security notes:
 * - Only ciphertext is embedded; the plaintext never appears in the file.
 * - The embedded JSON has every '<' unicode-escaped so data can never
 *   break out of the script block.
 * - The inline renderer builds DOM exclusively via createElement /
 *   textContent (never innerHTML), so vault data containing markup is
 *   displayed, not executed.
 * - A restrictive CSP meta tag forbids any network / external resource.
 * - crypto.subtle requires a secure context; file:// and localhost
 *   qualify in Chrome/Safari/Firefox. The page shows a hint otherwise.
 */

const INLINE_CSS = String.raw`
:root{
  --bg:#f5f5f7; --card:#ffffff; --text:#1d1d1f; --muted:#6e6e73;
  --border:rgba(0,0,0,.08); --accent:#0071e3; --accent-text:#ffffff;
  --danger:#d70015; --chip:#f0f0f2; --input:#ffffff;
  --shadow:0 4px 24px rgba(0,0,0,.06);
}
@media (prefers-color-scheme:dark){
  :root{
    --bg:#000000; --card:#1c1c1e; --text:#f5f5f7; --muted:#a1a1a6;
    --border:rgba(255,255,255,.12); --accent:#2997ff; --accent-text:#ffffff;
    --danger:#ff6961; --chip:#2c2c2e; --input:#2c2c2e;
    --shadow:0 4px 24px rgba(0,0,0,.4);
  }
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{
  margin:0; background:var(--bg); color:var(--text);
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",
    "PingFang SC","Microsoft YaHei",sans-serif;
  font-size:15px; line-height:1.5; -webkit-font-smoothing:antialiased;
}
.wrap{max-width:760px;margin:0 auto;padding:32px 20px 64px}
header{text-align:center;margin:24px 0 28px}
.logo{font-size:34px;font-weight:700;letter-spacing:-.02em}
.sub{color:var(--muted);margin-top:6px;font-size:14px}
.card{
  background:var(--card);border:1px solid var(--border);border-radius:18px;
  box-shadow:var(--shadow);padding:22px;margin-bottom:16px;
}
.lock-card{max-width:420px;margin:0 auto}
.lock-card h1{font-size:20px;margin:0 0 8px;font-weight:600}
.hint{color:var(--muted);font-size:13px;margin:0 0 18px}
label{display:block;font-size:13px;color:var(--muted);margin-bottom:6px}
input[type=password],input[type=search]{
  width:100%;padding:12px 14px;font-size:16px;color:var(--text);
  background:var(--input);border:1px solid var(--border);border-radius:12px;
  outline:none;
}
input[type=password]:focus,input[type=search]:focus{
  border-color:var(--accent);box-shadow:0 0 0 3px rgba(0,113,227,.25);
}
.btn{
  appearance:none;border:none;cursor:pointer;font:inherit;
  background:var(--accent);color:var(--accent-text);
  padding:12px 20px;border-radius:980px;font-weight:600;width:100%;
  margin-top:14px;
}
.btn:disabled{opacity:.55;cursor:default}
.btn-ghost{
  appearance:none;cursor:pointer;font:inherit;font-size:13px;
  background:var(--chip);color:var(--text);border:none;
  padding:5px 12px;border-radius:980px;white-space:nowrap;
}
.btn-ghost:active{opacity:.7}
.err{color:var(--danger);font-size:14px;margin:14px 0 0;display:none}
.warn{
  background:var(--chip);border-radius:12px;padding:12px 14px;
  font-size:13px;color:var(--muted);margin-top:16px;display:none;
}
.toolbar{display:flex;gap:10px;align-items:center;margin-bottom:14px}
.toolbar input[type=search]{flex:1}
.toolbar .btn-ghost{padding:10px 16px;font-size:14px}
.counts{color:var(--muted);font-size:13px;margin:0 2px 18px}
h2.section{font-size:17px;font-weight:600;margin:28px 2px 12px}
.item-title{font-size:16px;font-weight:600;margin:0;word-break:break-word}
.item-sub{color:var(--muted);font-size:13px;margin-top:2px;word-break:break-word}
.tags{margin-top:8px}
.tag{
  display:inline-block;background:var(--chip);color:var(--muted);
  font-size:12px;padding:2px 10px;border-radius:980px;margin:0 6px 6px 0;
}
.rows{margin-top:14px;border-top:1px solid var(--border)}
.row{
  display:flex;align-items:flex-start;gap:12px;padding:10px 0;
  border-bottom:1px solid var(--border);
}
.row:last-child{border-bottom:none}
.row-label{flex:0 0 92px;color:var(--muted);font-size:13px;padding-top:3px}
.row-value{flex:1;min-width:0;word-break:break-all;white-space:pre-wrap}
.row-actions{display:flex;gap:6px;flex-shrink:0}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
.totp-code{
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:24px;font-weight:600;letter-spacing:.12em;
}
.totp-meta{color:var(--muted);font-size:12px;margin-top:2px}
.totp-bar{height:3px;background:var(--chip);border-radius:2px;margin-top:8px;overflow:hidden}
.totp-bar-fill{height:100%;background:var(--accent);border-radius:2px;transition:width .25s linear}
.empty{color:var(--muted);text-align:center;padding:28px 0;font-size:14px}
footer{color:var(--muted);font-size:12px;text-align:center;margin-top:36px;line-height:1.7}
@media (max-width:560px){
  .wrap{padding:20px 14px 48px}
  .row{flex-wrap:wrap}
  .row-label{flex-basis:100%;padding-top:0}
}
`;

// NOTE: this script is embedded verbatim. It must not contain backticks or
// "${" sequences. All vault data is rendered via textContent only.
const INLINE_JS = String.raw`
(function () {
  'use strict';
  var EMBEDDED = __EMBEDDED_JSON__;

  var lockView = document.getElementById('lockView');
  var appView = document.getElementById('appView');
  var form = document.getElementById('unlockForm');
  var pwInput = document.getElementById('pw');
  var unlockBtn = document.getElementById('unlockBtn');
  var errBox = document.getElementById('err');
  var warnBox = document.getElementById('warn');
  var searchInput = document.getElementById('search');
  var lockBtn = document.getElementById('lockBtn');
  var countsBox = document.getElementById('counts');
  var content = document.getElementById('content');

  var data = null;      // decrypted backup data (null while locked)
  var totpJobs = [];    // live TOTP widgets currently on screen
  var timer = null;

  if (!window.crypto || !crypto.subtle) {
    warnBox.style.display = 'block';
    warnBox.textContent = '当前浏览器环境不支持 WebCrypto（crypto.subtle），无法解密。' +
      '请用 Chrome / Safari / Firefox 直接打开本文件（file:// 属于安全上下文），' +
      '不要在微信等内置浏览器或不安全的 http 页面中打开。';
    unlockBtn.disabled = true;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) {
      if (arguments[i]) parent.appendChild(arguments[i]);
    }
    return parent;
  }
  function str(v) { return v == null ? '' : String(v); }
  function arr(v) { return Array.isArray(v) ? v : []; }

  function b64ToBytes(b64) {
    var binary = atob(b64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function showError(msg) {
    errBox.textContent = msg;
    errBox.style.display = 'block';
  }
  function hideError() { errBox.style.display = 'none'; }

  // ---- unlock -----------------------------------------------------------
  // Must mirror deriveKeys('backup@facetvault.local', password, kdfSalt,
  // 600000): PBKDF2-SHA256, salt = UTF8(email + ':' + kdfSaltB64), 256-bit
  // AES-GCM key. Any failure (wrong password / corrupt data) shows the same
  // generic message and reveals nothing.
  async function unlock() {
    var password = pwInput.value;
    if (!password) { showError('请输入主密码。'); return; }
    hideError();
    unlockBtn.disabled = true;
    unlockBtn.textContent = '正在解密…';
    try {
      var enc = new TextEncoder();
      var baseKey = await crypto.subtle.importKey(
        'raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
      var saltBytes = enc.encode('backup@facetvault.local:' + EMBEDDED.kdfSalt);
      var kekBits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: 600000 },
        baseKey, 256);
      var kek = await crypto.subtle.importKey(
        'raw', kekBits, { name: 'AES-GCM' }, false, ['decrypt']);
      var plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBytes(EMBEDDED.iv) }, kek, b64ToBytes(EMBEDDED.data));
      var backup = JSON.parse(new TextDecoder().decode(plain));
      var d = (backup && backup.data) || {};
      data = {
        accounts: arr(d.accounts),
        identities: arr(d.identities),
        links: arr(d.links),
        assets: arr(d.assets),
        prefs: d.prefs || {},
        exportedAt: str(backup && backup.exportedAt)
      };
      pwInput.value = '';
      lockView.style.display = 'none';
      appView.style.display = 'block';
      searchInput.value = '';
      render('');
      searchInput.focus();
    } catch (e) {
      data = null;
      showError('密码不正确，或数据已损坏。请检查后重试。');
    } finally {
      unlockBtn.disabled = false;
      unlockBtn.textContent = '解锁';
    }
  }

  function lock() {
    data = null;
    totpJobs = [];
    if (timer) { clearInterval(timer); timer = null; }
    content.textContent = '';
    countsBox.textContent = '';
    searchInput.value = '';
    pwInput.value = '';
    hideError();
    appView.style.display = 'none';
    lockView.style.display = 'block';
    pwInput.focus();
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    unlock();
  });
  lockBtn.addEventListener('click', lock);
  searchInput.addEventListener('input', function () { render(searchInput.value); });

  // ---- clipboard --------------------------------------------------------
  function copyText(text, btn) {
    function done() {
      var old = btn.textContent;
      btn.textContent = '已复制';
      setTimeout(function () { btn.textContent = old; }, 1200);
    }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { /* ignore */ }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  }

  // ---- field rows -------------------------------------------------------
  // opts: { secret:bool, copy:bool, mono:bool, link:bool }
  function fieldRow(label, value, opts) {
    opts = opts || {};
    value = str(value);
    if (!value) return null;
    var row = el('div', 'row');
    add(row, el('div', 'row-label', label));
    var valueBox = el('div', 'row-value' + (opts.mono ? ' mono' : ''));
    var actions = el('div', 'row-actions');
    if (opts.link && /^https?:\/\//i.test(value)) {
      var a = el('a', null, value);
      a.href = value;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      add(valueBox, a);
    } else if (opts.secret) {
      var span = el('span', null, '••••••••••');
      var shown = false;
      var toggle = el('button', 'btn-ghost', '显示');
      toggle.type = 'button';
      toggle.addEventListener('click', function () {
        shown = !shown;
        span.textContent = shown ? value : '••••••••••';
        toggle.textContent = shown ? '隐藏' : '显示';
      });
      add(valueBox, span);
      add(actions, toggle);
    } else {
      valueBox.textContent = value;
    }
    if (opts.copy) {
      var copyBtn = el('button', 'btn-ghost', '复制');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', function () { copyText(value, copyBtn); });
      add(actions, copyBtn);
    }
    add(row, valueBox);
    if (actions.childNodes.length) add(row, actions);
    return row;
  }

  function customFieldRows(fields) {
    var rows = [];
    arr(fields).forEach(function (f) {
      if (!f || !str(f.value)) return;
      rows.push(fieldRow(str(f.key) || '自定义字段', f.value,
        { secret: !!f.sensitive, copy: true, mono: !!f.sensitive }));
    });
    return rows;
  }

  // ---- TOTP -------------------------------------------------------------
  function base32Decode(s) {
    var clean = str(s).toUpperCase().replace(/[\s-]+/g, '').replace(/=+$/, '');
    if (!/^[A-Z2-7]+$/.test(clean)) return null;
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    var bits = 0, val = 0, out = [];
    for (var i = 0; i < clean.length; i++) {
      val = (val << 5) | alphabet.indexOf(clean.charAt(i));
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        out.push((val >>> bits) & 255);
        val &= (1 << bits) - 1;
      }
    }
    return new Uint8Array(out);
  }

  function parseTotp(secretOrUri) {
    var s = str(secretOrUri).trim();
    if (!s) return null;
    var secret = s, digits = 6, period = 30, algo = 'SHA-1';
    if (/^otpauth:\/\//i.test(s)) {
      try {
        var u = new URL(s);
        var p = u.searchParams;
        secret = p.get('secret') || '';
        digits = parseInt(p.get('digits') || '6', 10) || 6;
        period = parseInt(p.get('period') || '30', 10) || 30;
        var a = (p.get('algorithm') || 'SHA1').toUpperCase().replace(/-/g, '');
        if (a === 'SHA256') algo = 'SHA-256';
        else if (a === 'SHA512') algo = 'SHA-512';
        else if (a !== 'SHA1') return null;
      } catch (e) { return null; }
    }
    var key = base32Decode(secret);
    if (!key || !key.length) return null;
    digits = Math.min(10, Math.max(4, digits));
    period = Math.min(300, Math.max(5, period));
    return { key: key, digits: digits, period: period, algo: algo, keyPromise: null };
  }

  async function totpCode(cfg, counter) {
    if (!cfg.keyPromise) {
      cfg.keyPromise = crypto.subtle.importKey(
        'raw', cfg.key, { name: 'HMAC', hash: cfg.algo }, false, ['sign']);
    }
    var key = await cfg.keyPromise;
    var msg = new ArrayBuffer(8);
    var dv = new DataView(msg);
    dv.setUint32(0, Math.floor(counter / 4294967296));
    dv.setUint32(4, counter >>> 0);
    var sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
    var off = sig[sig.length - 1] & 15;
    var bin = ((sig[off] & 127) << 24) | ((sig[off + 1] & 255) << 16) |
      ((sig[off + 2] & 255) << 8) | (sig[off + 3] & 255);
    var code = String(bin % Math.pow(10, cfg.digits));
    while (code.length < cfg.digits) code = '0' + code;
    return code;
  }

  function totpRow(secretOrUri) {
    var cfg = parseTotp(secretOrUri);
    if (!cfg) return null;
    var row = el('div', 'row');
    add(row, el('div', 'row-label', '双重验证'));
    var valueBox = el('div', 'row-value');
    var codeEl = el('div', 'totp-code', '------');
    var metaEl = el('div', 'totp-meta', '');
    var bar = el('div', 'totp-bar');
    var fill = el('div', 'totp-bar-fill');
    fill.style.width = '100%';
    add(bar, fill);
    add(valueBox, codeEl, metaEl, bar);
    var actions = el('div', 'row-actions');
    var copyBtn = el('button', 'btn-ghost', '复制');
    copyBtn.type = 'button';
    var job = { cfg: cfg, codeEl: codeEl, metaEl: metaEl, fill: fill, code: '', lastCounter: -1, busy: false };
    copyBtn.addEventListener('click', function () {
      if (job.code) copyText(job.code, copyBtn);
    });
    add(actions, copyBtn);
    add(row, valueBox, actions);
    totpJobs.push(job);
    return row;
  }

  function updateTotps() {
    var nowSec = Math.floor(Date.now() / 1000);
    totpJobs.forEach(function (job) {
      var period = job.cfg.period;
      var remaining = period - (nowSec % period);
      job.metaEl.textContent = remaining + ' 秒后刷新';
      job.fill.style.width = Math.round((remaining / period) * 100) + '%';
      var counter = Math.floor(nowSec / period);
      if (counter === job.lastCounter || job.busy) return;
      job.busy = true;
      totpCode(job.cfg, counter).then(function (code) {
        job.code = code;
        job.lastCounter = counter;
        job.codeEl.textContent = code.length === 6
          ? code.slice(0, 3) + ' ' + code.slice(3) : code;
      }).catch(function () {
        job.codeEl.textContent = '计算失败';
      }).then(function () { job.busy = false; });
    });
  }

  // ---- rendering --------------------------------------------------------
  function matches(query, parts) {
    if (!query) return true;
    var hay = parts.join(' ').toLowerCase();
    return query.toLowerCase().split(/\s+/).every(function (term) {
      return !term || hay.indexOf(term) !== -1;
    });
  }

  function labelFor(list, id) {
    var hit = arr(list).filter(function (x) { return x && x.id === id; })[0];
    return hit ? str(hit.label) : '';
  }

  function accountCard(acc, identityNameById) {
    var card = el('div', 'card');
    add(card, el('h3', 'item-title', str(acc.service) || '未命名服务'));
    var sub = [];
    var status = labelFor(data.prefs.statuses, acc.statusId);
    if (status) sub.push(status);
    var linked = data.links
      .filter(function (l) { return l.accountId === acc.id; })
      .map(function (l) { return identityNameById[l.identityId]; })
      .filter(Boolean);
    if (linked.length) sub.push('身份：' + linked.join('、'));
    if (sub.length) add(card, el('div', 'item-sub', sub.join(' · ')));

    var rows = el('div', 'rows');
    var login = str(acc.account) || str(acc.username);
    add(rows,
      fieldRow('账号', login, { copy: true }),
      acc.username && acc.username !== login
        ? fieldRow('用户名', acc.username, { copy: true }) : null,
      fieldRow('密码', acc.password, { secret: true, copy: true, mono: true }),
      fieldRow('网址', acc.url, { link: true, copy: true }),
      fieldRow('恢复邮箱', acc.recoveryEmail, { copy: true }),
      fieldRow('平台 ID', acc.platformId, { copy: true }),
      totpRow(acc.totpSecret),
      fieldRow('恢复码', acc.totpRecoveryCodes, { secret: true, copy: true, mono: true }),
      fieldRow('备注', acc.notes, {})
    );
    customFieldRows(acc.customFields).forEach(function (r) { add(rows, r); });
    arr(acc.passwordHistory).forEach(function (h, i) {
      if (!h || !str(h.password)) return;
      var when = h.changedAt ? new Date(h.changedAt).toLocaleDateString() : '';
      add(rows, fieldRow('旧密码' + (when ? '（' + when + '）' : ' ' + (i + 1)),
        h.password, { secret: true, copy: true, mono: true }));
    });
    if (rows.childNodes.length) add(card, rows);
    return card;
  }

  function identityCard(idn) {
    var card = el('div', 'card');
    add(card, el('h3', 'item-title', str(idn.name) || '未命名身份'));
    var linkedCount = data.links.filter(function (l) {
      return l.identityId === idn.id;
    }).length;
    if (linkedCount) {
      add(card, el('div', 'item-sub', '关联 ' + linkedCount + ' 个账号'));
    }
    var tags = arr(idn.tags).filter(Boolean);
    if (tags.length) {
      var tagBox = el('div', 'tags');
      tags.forEach(function (t) { add(tagBox, el('span', 'tag', t)); });
      add(card, tagBox);
    }
    if (str(idn.notes)) {
      var rows = el('div', 'rows');
      add(rows, fieldRow('备注', idn.notes, {}));
      add(card, rows);
    }
    return card;
  }

  function assetCard(asset, ownerName) {
    var card = el('div', 'card');
    add(card, el('h3', 'item-title', str(asset.name) || '未命名资产'));
    var sub = [];
    var type = labelFor(data.prefs.assetTypes, asset.category) || str(asset.category);
    if (type) sub.push(type);
    if (ownerName) sub.push('归属：' + ownerName);
    if (str(asset.status)) sub.push(str(asset.status));
    if (asset.expiresAt) {
      sub.push('到期：' + new Date(asset.expiresAt).toLocaleDateString());
    }
    if (sub.length) add(card, el('div', 'item-sub', sub.join(' · ')));
    var rows = el('div', 'rows');
    add(rows,
      fieldRow('内容', asset.value, { secret: true, copy: true, mono: true }),
      fieldRow('网址', asset.url, { link: true, copy: true }),
      fieldRow('备注', asset.notes, {})
    );
    customFieldRows(asset.customFields).forEach(function (r) { add(rows, r); });
    if (rows.childNodes.length) add(card, rows);
    return card;
  }

  function section(title, cards) {
    if (!cards.length) return;
    add(content, el('h2', 'section', title + '（' + cards.length + '）'));
    cards.forEach(function (c) { add(content, c); });
  }

  function render(query) {
    if (!data) return;
    query = str(query).trim();
    totpJobs = [];
    content.textContent = '';

    var identityNameById = {};
    data.identities.forEach(function (i) { identityNameById[i.id] = str(i.name); });
    var accountNameById = {};
    data.accounts.forEach(function (a) { accountNameById[a.id] = str(a.service); });

    var accountCards = data.accounts.filter(function (a) {
      return matches(query, [a.service, a.account, a.username, a.url,
        a.recoveryEmail, a.notes].map(str));
    }).map(function (a) { return accountCard(a, identityNameById); });

    var identityCards = data.identities.filter(function (i) {
      return matches(query, [i.name, i.notes].concat(arr(i.tags)).map(str));
    }).map(identityCard);

    var assetCards = data.assets.filter(function (a) {
      return matches(query, [a.name, a.category, a.url, a.notes].map(str));
    }).map(function (a) {
      var owner = a.ownerType === 'identity'
        ? identityNameById[a.ownerId] : accountNameById[a.ownerId];
      return assetCard(a, owner || '');
    });

    var counts = data.accounts.length + ' 个账号 · ' +
      data.identities.length + ' 个身份 · ' + data.assets.length + ' 项资产';
    if (data.exportedAt) {
      var d = new Date(data.exportedAt);
      if (!isNaN(d.getTime())) counts += ' · 备份于 ' + d.toLocaleString();
    }
    countsBox.textContent = counts;

    if (!accountCards.length && !identityCards.length && !assetCards.length) {
      add(content, el('div', 'empty',
        query ? '没有匹配「' + query + '」的内容。' : '这个备份里没有任何内容。'));
    } else {
      section('账号', accountCards);
      section('身份', identityCards);
      section('资产', assetCards);
    }

    if (!timer) timer = setInterval(updateTotps, 1000);
    updateTotps();
  }
})();
`;

function formatGeneratedAt(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/**
 * Build a self-contained offline emergency HTML file from a plaintext
 * native backup JSON string, encrypted with `password` (same scheme as
 * encryptBackup, so the embedded blob also decrypts via decryptBackup).
 */
export async function buildEmergencyHtml(
  backupPlainJson: string, password: string,
): Promise<string> {
  const encryptedJson = await encryptBackup(backupPlainJson, password);
  // Escape '<' so embedded data can never terminate the <script> block
  // (defense in depth: the ciphertext JSON is base64, but keep the rule).
  const embedded = encryptedJson
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const script = INLINE_JS.replace('__EMBEDDED_JSON__', () => embedded);
  const generatedAt = formatGeneratedAt(new Date());

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>FacetVault 离线应急包</title>
<style>${INLINE_CSS}</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="logo">FacetVault</div>
    <div class="sub">离线应急包 · 生成于 ${generatedAt}</div>
  </header>

  <div id="lockView" class="card lock-card">
    <h1>解锁应急包</h1>
    <p class="hint">这是 FacetVault 的离线应急备份，数据以加密形式保存在本文件中，
      解密只在你这台设备上本地进行，不联网、不上传。请输入生成时设置的主密码。</p>
    <form id="unlockForm">
      <label for="pw">主密码</label>
      <input id="pw" type="password" autocomplete="current-password"
        autocapitalize="off" autocorrect="off" spellcheck="false" autofocus>
      <button id="unlockBtn" class="btn" type="submit">解锁</button>
      <p id="err" class="err" role="alert"></p>
      <div id="warn" class="warn"></div>
    </form>
  </div>

  <div id="appView" style="display:none">
    <div class="toolbar">
      <input id="search" type="search" placeholder="搜索服务、账号、身份、资产…"
        autocapitalize="off" autocorrect="off" spellcheck="false">
      <button id="lockBtn" class="btn-ghost" type="button">锁定</button>
    </div>
    <p id="counts" class="counts"></p>
    <main id="content"></main>
  </div>

  <footer>
    本文件为单文件离线应急包，无任何外部资源，断网也可打开。<br>
    请妥善保管：任何拿到本文件并知道主密码的人都能查看全部内容。<br>
    使用完毕后请点击「锁定」并关闭页面。
  </footer>
</div>
<noscript><p style="text-align:center">需要启用 JavaScript 才能在本地解密。</p></noscript>
<script>${script}</script>
</body>
</html>
`;
}
