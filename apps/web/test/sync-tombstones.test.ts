import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applicableTombstones } from '../src/lib/syncTombstones.js';

test('tombstone older than a re-added link in the same payload is dropped', () => {
  const out = applicableTombstones({
    links: [{ identityId: 'i1', accountId: 'a1', revision: 7 }],
    tombstones: [{ entityType: 'link', entityId: 'i1:a1', revision: 5 }],
  });
  assert.deepEqual(out, []);
});

test('tombstone newer than the row still applies', () => {
  const out = applicableTombstones({
    accounts: [{ id: 'a1', revision: 3 }],
    tombstones: [{ entityType: 'account', entityId: 'a1', revision: 9 }],
  });
  assert.deepEqual(out, [{ kind: 'account', entityId: 'a1' }]);
});

test('tombstone at the same revision as the row still applies', () => {
  const out = applicableTombstones({
    links: [{ identityId: 'i1', accountId: 'a1', revision: 5 }],
    tombstones: [{ entityType: 'link', entityId: 'i1:a1', revision: 5 }],
  });
  assert.deepEqual(out, [{ kind: 'link', entityId: 'i1:a1' }]);
});

test('tombstones without a row in the payload apply as before', () => {
  const out = applicableTombstones({
    accounts: [{ id: 'a2', revision: 10 }],
    assets: [{ id: 's1', revision: 4 }],
    tombstones: [
      { entityType: 'account', entityId: 'a1', revision: 6 },
      { entityType: 'asset', entityId: 's1', revision: 8 },
      { entityType: 'identity', entityId: 'i9', revision: 2 },
    ],
  });
  assert.deepEqual(out, [
    { kind: 'account', entityId: 'a1' },
    { kind: 'asset', entityId: 's1' },
    { kind: 'identity', entityId: 'i9' },
  ]);
});
