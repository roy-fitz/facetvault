import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonthsClamped, extendExpiry, extendPlanExpiry, expirySummary } from '../src/lib/quickDate.js';
import { normalizeUrlInput } from '../src/lib/safeUrl.js';

test('addMonthsClamped clamps end of month', () => {
  const jan31 = new Date(2026, 0, 31, 12).getTime();
  const feb = new Date(addMonthsClamped(jan31, 1));
  assert.equal(feb.getMonth(), 1); assert.equal(feb.getDate(), 28);
  const plusYear = new Date(addMonthsClamped(jan31, 12));
  assert.equal(plusYear.getFullYear(), 2027); assert.equal(plusYear.getDate(), 31);
});

test('extendExpiry stacks on unexpired date, restarts from now when expired', () => {
  const now = new Date(2026, 5, 15, 10).getTime();
  const future = new Date(2026, 7, 20, 23, 59, 59).getTime();
  assert.equal(new Date(extendExpiry(future, 1, now)).getMonth(), 8);
  const past = new Date(2026, 0, 1).getTime();
  assert.equal(new Date(extendExpiry(past, 3, now)).getMonth(), 8);
  assert.equal(new Date(extendExpiry(null, 12, now)).getFullYear(), 2027);
});

test('extendPlanExpiry days and months', () => {
  const now = new Date(2026, 5, 15, 10).getTime();
  assert.equal(new Date(extendPlanExpiry(null, { days: 7 }, now)).getDate(), 22);
  assert.equal(new Date(extendPlanExpiry(null, { months: 1 }, now)).getMonth(), 6);
});

test('expirySummary wording', () => {
  const now = new Date(2026, 5, 15, 10).getTime();
  assert.equal(expirySummary(null, now), '无到期日期');
  assert.match(expirySummary(now + 10 * 86400000, now), /剩余 10 天/);
  assert.match(expirySummary(now - 3 * 86400000, now), /已过期 3 天/);
});

test('normalizeUrlInput trims, completes bare domains, rejects dangerous', () => {
  assert.equal(normalizeUrlInput('  github.com '), 'https://github.com/');
  assert.equal(normalizeUrlInput('https://example.com/a'), 'https://example.com/a');
  assert.equal(normalizeUrlInput(''), '');
  assert.equal(normalizeUrlInput('javascript:alert(1)'), null);
  assert.equal(normalizeUrlInput('data:text/html,x'), null);
});
