import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTurnstile, removeTurnstileScripts } from '../src/lib/turnstile.js';

function fakeDom(existingSrcs: string[]) {
  const scripts = existingSrcs.map((src) => ({
    src, removed: false, listeners: {} as Record<string, Function>,
    remove() { this.removed = true; },
    addEventListener(ev: string, fn: Function) { this.listeners[ev] = fn; },
  }));
  const appended: any[] = [];
  const doc = {
    querySelectorAll: (sel: string) =>
      scripts.filter((s) => !s.removed && sel.includes('challenges')),
    querySelector: () => scripts.find((s) => !s.removed) ?? null,
    createElement: () => ({ src: '', async: false, defer: false, onerror: null }),
    head: { appendChild: (s: any) => appended.push(s) },
  };
  return { scripts, appended, doc };
}

test('retry removes old turnstile scripts and reinjects with _retry', async () => {
  const { scripts, appended, doc } = fakeDom([
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&_retry=1',
  ]);
  const win: any = {};
  const p = loadTurnstile({ retry: true, win, doc, timeoutMs: 1000, pollMs: 5 });
  assert.equal(scripts.every((s) => s.removed), true);
  assert.equal(appended.length, 1);
  assert.match(appended[0].src,
    /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js\?render=explicit&_retry=\d+$/);
  win.turnstile = { render() {} };
  assert.equal(await p, win.turnstile);
});

test('static phase only polls, never injects dynamically', async () => {
  const { appended, doc } = fakeDom([
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  ]);
  const win: any = {};
  await assert.rejects(
    loadTurnstile({ win, doc, timeoutMs: 30, pollMs: 5 }),
    /load-failed-static/);
  assert.equal(appended.length, 0);
});

test('removeTurnstileScripts counts removed nodes', () => {
  const { doc } = fakeDom([
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  ]);
  assert.equal(removeTurnstileScripts(doc), 1);
});
