// Which tombstones from a sync payload may be applied locally.
//
// A tombstone and a newer row for the same entity can travel in the
// same payload (link removed, then re-added, while this device was
// away). Applying every tombstone after putting the rows would delete
// the re-added entity locally even though the server holds it. A
// tombstone only wins when no row for the same entity in this payload
// carries a strictly newer revision; equal revision means the delete
// was part of the same write batch as the row, so the delete stands.
export interface SyncTombstone {
  entityType: string;
  entityId: string;
  revision: number;
}

export function applicableTombstones(data: {
  accounts?: { id: string; revision: number }[];
  identities?: { id: string; revision: number }[];
  assets?: { id: string; revision: number }[];
  links?: { identityId: string; accountId: string; revision: number }[];
  tombstones?: SyncTombstone[];
}): { kind: string; entityId: string }[] {
  const rowRevision = new Map<string, number>();
  const note = (kind: string, id: string, revision: number) => {
    const key = `${kind}:${id}`;
    if (revision > (rowRevision.get(key) ?? -1)) rowRevision.set(key, revision);
  };
  for (const r of data.accounts ?? []) note('account', r.id, r.revision);
  for (const r of data.identities ?? []) note('identity', r.id, r.revision);
  for (const r of data.assets ?? []) note('asset', r.id, r.revision);
  for (const l of data.links ?? [])
    note('link', `${l.identityId}:${l.accountId}`, l.revision);
  return (data.tombstones ?? [])
    .filter((t) => (rowRevision.get(`${t.entityType}:${t.entityId}`) ?? -1) <= t.revision)
    .map((t) => ({ kind: t.entityType, entityId: t.entityId }));
}
