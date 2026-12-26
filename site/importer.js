/** Send a large set of books to the server in parts. */

/** Give every record of a backup a new id, keeping the links between them. */
export function freshIds(data) {
  const ids = new Map();
  for (const key of ['ledgers', 'items', 'vouchers']) for (const row of data[key] ?? []) ids.set(row.id, crypto.randomUUID());
  return JSON.parse(JSON.stringify(data), (_, v) => (typeof v === 'string' ? (ids.get(v) ?? v) : v));
}

/** Ledgers go first, because vouchers are checked against them. */
export function* batches(data, maxBytes = 120_000, maxRows = 200) {
  for (const key of ['ledgers', 'items', 'masters', 'vouchers']) {
    let rows = [];
    let size = 0;
    for (const row of data[key] ?? []) {
      const length = JSON.stringify(row).length;
      if (rows.length && (size + length > maxBytes || rows.length >= maxRows)) {
        yield { [key]: rows };
        rows = [];
        size = 0;
      }
      rows.push(row);
      size += length;
    }
    if (rows.length) yield { [key]: rows };
  }
}

export async function upload(api, data, progress = () => {}) {
  const parts = [...batches(data)];
  await api('POST', 'import', { phase: 'start', profile: data.profile });
  for (const [i, part] of parts.entries()) {
    progress(`Upload ${i + 1} / ${parts.length}… page band na karein.`);
    await api('POST', 'import', part);
  }
  await api('POST', 'import', { phase: 'finish' });
  return { ledgers: data.ledgers?.length ?? 0, items: data.items?.length ?? 0, vouchers: data.vouchers?.length ?? 0 };
}
