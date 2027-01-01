import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVICE_PRESETS, matchServicePreset, suggestServices, domainOf, faviconUrl } from '../src/lib/services.js';
import { PRESET_ASSET_TYPES, resolveAssetType } from '@facetvault/shared';

test('service presets cover required brands with urls', () => {
  assert.ok(SERVICE_PRESETS.length >= 40);
  for (const name of ['Google', 'Apple', 'GitHub', 'Cloudflare', 'ChatGPT', 'Claude',
    'Microsoft', 'AWS', 'Vercel', 'X', 'Telegram', 'Discord', 'Notion', 'Figma',
    'Steam', 'Netflix', 'Spotify', 'PayPal', 'Stripe', '微信', '支付宝', '淘宝',
    '京东', '抖音', '哔哩哔哩', '小红书', '网易', 'QQ', '阿里云', '腾讯云']) {
    const preset = matchServicePreset(name);
    assert.ok(preset, name);
    assert.match(preset!.url, /^https:\/\//);
  }
});

test('preset match by alias and suggestions', () => {
  assert.equal(matchServicePreset('谷歌')?.name, 'Google');
  assert.equal(matchServicePreset('b站')?.name, '哔哩哔哩');
  assert.equal(matchServicePreset('不存在的服务'), null);
  assert.ok(suggestServices('git').some((s) => s.name === 'GitHub'));
  assert.ok(suggestServices('腾').some((s) => s.name === '腾讯云'));
  assert.deepEqual(suggestServices(''), []);
});

test('domain and favicon sources', () => {
  assert.equal(domainOf('https://www.example.com/login'), 'example.com');
  assert.equal(domainOf('example.com'), 'example.com');
  assert.equal(domainOf(''), '');
  assert.equal(domainOf('not a url'), '');
  assert.equal(faviconUrl('duckduckgo', '', 'example.com'),
    'https://icons.duckduckgo.com/ip3/example.com.ico');
  assert.equal(faviconUrl('google', '', 'example.com'),
    'https://www.google.com/s2/favicons?domain=example.com&sz=64');
  assert.equal(faviconUrl('custom', 'https://unavatar.io/{domain}', 'example.com'),
    'https://unavatar.io/example.com');
  assert.equal(faviconUrl('custom', 'http://unavatar.io/{domain}', 'example.com'), '');
  assert.equal(faviconUrl('builtin', '', 'example.com'), '');
  assert.equal(faviconUrl('duckduckgo', '', ''), '');
});

test('asset type presets scopes and legacy fallback', () => {
  assert.equal(PRESET_ASSET_TYPES.filter((t) => t.scope === 'account').length, 6);
  assert.equal(PRESET_ASSET_TYPES.filter((t) => t.scope === 'identity').length, 6);
  assert.equal(PRESET_ASSET_TYPES.filter((t) => t.scope === 'general').length, 1);
  assert.equal(resolveAssetType('服务器', undefined).id, 'vps');
  assert.equal(resolveAssetType('手机号', undefined).id, 'phone-sim');
  assert.equal(resolveAssetType('api-key', undefined).label, 'API Key / Token');
  // deleted custom type -> falls back to 其他, data preserved
  assert.equal(resolveAssetType('deleted-custom-id', PRESET_ASSET_TYPES).id, 'other');
  assert.equal(resolveAssetType('项目', undefined).id, 'other');
});
