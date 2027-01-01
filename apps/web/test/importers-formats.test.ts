import { test } from 'node:test';
import assert from 'node:assert';
import { PRESET_STATUSES } from '@facetvault/shared';
import {
  autoImportIdentity, detectFormat, emptyAccount, exportStandardCsv, importFormatLabel,
  importStats, parseBitwardenJsonDetailed, parseCsv, parseKeepassXmlDetailed,
  rowsToAccounts, rowsToAccountsDetailed,
} from '../src/importers/index.js';

const SECRET = 'JBSWY3DPEHPK3PXP';

test('detect: five manager formats auto-recognized with clear labels', () => {
  const cases: [string, string, string][] = [
    ['chrome.csv', 'name,url,username,password,note\nGitHub,https://github.com,roy,pw,', 'chrome'],
    ['edge.csv', 'name,url,username,password\nGitHub,https://github.com,roy,pw', 'chrome'],
    ['bw.csv', 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,GitHub,,,,https://github.com,roy,pw,', 'bitwarden-csv'],
    ['1p.csv', 'Title,Website,Username,Password,Notes,One-Time Password\nGitHub,https://github.com,roy,pw,,', '1password'],
    ['apple.csv', 'Title,URL,Username,Password,Notes,OTPAuth\nGitHub,https://github.com,roy,pw,,', 'apple'],
    ['keepassxc.csv', 'Group,Title,Username,Password,URL,Notes,TOTP\nWeb,GitHub,roy,pw,https://github.com,,', 'keepass'],
    ['keepass2.csv', 'Account,Login Name,Password,Web Site,Comments\nGitHub,roy,pw,https://github.com,', 'keepass'],
  ];
  for (const [name, text, format] of cases) {
    const { headers } = parseCsv(text);
    assert.equal(detectFormat(name, text, headers), format, name);
  }
  assert.equal(detectFormat('bw.json', '{"encrypted":false,"items":[]}', []), 'bitwarden-json');
  assert.equal(detectFormat('export.xml', '<KeePassFile></KeePassFile>', []), 'keepass');
  assert.equal(detectFormat('export.txt', '<?xml version="1.0"?><KeePassFile/>', []), 'keepass');
  assert.equal(importFormatLabel('bitwarden-json'), 'Bitwarden JSON');
  assert.equal(importFormatLabel('chrome'), 'Chrome / Edge / Brave CSV');
  assert.equal(importFormatLabel('keepass', 'x.xml'), 'KeePass XML');
  assert.equal(importFormatLabel('keepass', 'x.csv'), 'KeePass CSV');
});

test('bitwarden JSON: totp, notes, uris, custom fields, folder; non-login skipped', () => {
  const text = JSON.stringify({
    encrypted: false,
    folders: [{ id: 'f1', name: '工作' }],
    items: [
      { type: 1, name: 'GitHub', folderId: 'f1', notes: '主账号',
        login: { uris: [{ uri: 'https://github.com' }, { uri: 'https://gist.github.com' }],
                 username: 'roy@example.com', password: 'pw', totp: SECRET },
        fields: [
          { name: 'platformId', value: 'roy-gh', type: 0 },
          { name: 'API Token', value: 'tok', type: 1 },
          { name: 'linked', value: '100', type: 3 },
        ] },
      { type: 2, name: '安全笔记', notes: 'x' },
      { type: 3, name: '信用卡' },
    ],
  });
  const { accounts, skipped } = parseBitwardenJsonDetailed(text);
  assert.equal(accounts.length, 1);
  assert.equal(skipped, 2);
  const [a] = accounts;
  assert.equal(a.totpSecret, SECRET);
  assert.equal(a.notes, '主账号');
  assert.equal(a.url, 'https://github.com');
  assert.equal(a.platformId, 'roy-gh');
  assert.deepEqual(a.customFields, [
    { key: 'API Token', value: 'tok', sensitive: true },
    { key: '其他网址', value: 'https://gist.github.com', sensitive: false },
    { key: '文件夹', value: '工作', sensitive: false },
  ]);
  assert.throws(() => parseBitwardenJsonDetailed('{"encrypted":true,"data":"x"}'), /加密导出/);
  assert.throws(() => parseBitwardenJsonDetailed('{"foo":1}'), /未识别的 JSON/);
});

test('bitwarden CSV: fields column, multi-uri, type filter, totp', () => {
  const csv = [
    'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
    `工作,,login,GitHub,备注,"platformId: roy-gh\n会员等级: Pro",0,"https://github.com,https://gist.github.com",roy,pw,${SECRET}`,
    ',,note,随手记,内容,,, ,,,',
  ].join('\n');
  const { headers, rows } = parseCsv(csv);
  assert.equal(detectFormat('bw.csv', csv, headers), 'bitwarden-csv');
  const { accounts, skipped } = rowsToAccountsDetailed('bitwarden-csv', rows);
  assert.equal(accounts.length, 1);
  assert.equal(skipped, 1);
  assert.equal(accounts[0].platformId, 'roy-gh');
  assert.equal(accounts[0].totpSecret, SECRET);
  assert.equal(accounts[0].notes, '备注');
  assert.ok(accounts[0].customFields?.some((f) => f.key === '会员等级' && f.value === 'Pro'));
  assert.ok(accounts[0].customFields?.some((f) => f.key === '文件夹' && f.value === '工作'));
  assert.ok(accounts[0].customFields?.some((f) => f.key === '其他网址'));
});

test('1password CSV: one-time password and tags', () => {
  const csv = `Title,Website,Username,Password,Notes,One-Time Password,Tags\nGitHub,https://github.com,roy,pw,备注,otpauth://totp/GitHub:roy?secret=${SECRET}&issuer=GitHub,工作;重要`;
  const { headers, rows } = parseCsv(csv);
  assert.equal(detectFormat('1p.csv', csv, headers), '1password');
  const [a] = rowsToAccounts('1password', rows);
  assert.match(a.totpSecret, new RegExp(SECRET));
  assert.ok(a.customFields?.some((f) => f.key === '标签'));
});

test('keepass CSV (XC + classic) and XML with totp + custom fields', () => {
  const xc = `Group,Title,Username,Password,URL,Notes,TOTP\nWeb,GitHub,roy,pw,https://github.com,备注,${SECRET}`;
  const [a] = rowsToAccounts('keepass', parseCsv(xc).rows);
  assert.equal(a.totpSecret, SECRET);
  assert.ok(a.customFields?.some((f) => f.key === '分组' && f.value === 'Web'));

  const classic = 'Account,Login Name,Password,Web Site,Comments\nGitHub,roy,pw,https://github.com,备注';
  const [b] = rowsToAccounts('keepass', parseCsv(classic).rows);
  assert.equal(b.service, 'GitHub');
  assert.equal(b.account, 'roy');

  const xml = `<?xml version="1.0" encoding="utf-8"?>
<KeePassFile><Root><Group><Name>Web</Name>
<Entry>
<String><Key>Title</Key><Value>GitHub &amp; Co</Value></String>
<String><Key>User Name</Key><Value>roy</Value></String>
<String><Key>Password</Key><Value Protected="True">p&lt;w</Value></String>
<String><Key>URL</Key><Value>https://github.com</Value></String>
<String><Key>Notes</Key><Value>备注</Value></String>
<String><Key>otp</Key><Value>otpauth://totp/GitHub:roy?secret=${SECRET}&amp;issuer=GitHub</Value></String>
<String><Key>API Token</Key><Value Protected="True">tok</Value></String>
<History><Entry>
<String><Key>Title</Key><Value>GitHub 旧版</Value></String>
<String><Key>Password</Key><Value>old-pw</Value></String>
</Entry></History>
</Entry>
<Entry><String><Key>Title</Key><Value></Value></String></Entry>
</Group></Root></KeePassFile>`;
  const { accounts, skipped } = parseKeepassXmlDetailed(xml);
  assert.equal(accounts.length, 1);
  assert.equal(skipped, 1);
  assert.equal(accounts[0].password, 'p<w');
  assert.match(accounts[0].totpSecret, new RegExp(SECRET));
  assert.deepEqual(accounts[0].customFields,
    [{ key: 'API Token', value: 'tok', sensitive: true }]);
});

test('standard CSV: Chrome fields, appendix + TOTP round-trip', () => {
  const account = {
    ...emptyAccount(), service: 'GitHub', serviceKey: 'github', url: 'https://github.com',
    account: 'roy@example.com', password: 'pw', platformId: 'roy-gh', username: 'roy',
    totpSecret: SECRET, notes: '主账号',
    customFields: [{ key: '会员等级', value: 'Pro', sensitive: false }],
  };
  const csv = exportStandardCsv([{ account, assets: [] }], PRESET_STATUSES);
  assert.equal(csv.split('\r\n')[0], 'name,url,username,password,note');
  const { headers, rows } = parseCsv(csv);
  assert.equal(detectFormat('standard.csv', csv, headers), 'chrome');
  const [back] = rowsToAccounts('chrome', rows);
  assert.equal(back.account, 'roy@example.com');
  assert.equal(back.platformId, 'roy-gh');
  assert.equal(back.username, 'roy');
  assert.equal(back.notes, '主账号');
  assert.match(back.totpSecret, new RegExp(SECRET));
  assert.deepEqual(back.customFields, account.customFields);
});

test('importStats: total / with-totp / exact duplicates', () => {
  const base = { ...emptyAccount(), service: 'GitHub', serviceKey: 'github',
    url: 'https://github.com', account: 'roy', password: 'pw', totpSecret: SECRET };
  const existing = [base];
  const pending = [
    { ...base, totpSecret: `otpauth://totp/GitHub:roy?secret=${SECRET}&issuer=GitHub` }, // exact
    { ...base, password: 'other' }, // same login, not exact
    { ...base, account: 'roy2' }, // new
    { ...base, account: 'roy2' }, // exact dup within file
  ];
  assert.deepEqual(importStats(pending, existing),
    { total: 4, withTotp: 4, exactDuplicates: 2 });
});

test('autoImportIdentity: dated name, dedupe suffix, unused color', () => {
  const date = new Date('2026-12-30T00:00:00Z');
  const first = autoImportIdentity('Bitwarden JSON', [], date);
  assert.equal(first.name, '导入 · Bitwarden JSON · 2026-12-30');
  const second = autoImportIdentity('Bitwarden JSON',
    [{ name: first.name, color: first.color }], date);
  assert.equal(second.name, '导入 · Bitwarden JSON · 2026-12-30 (2)');
  assert.notEqual(second.color, first.color);
});
