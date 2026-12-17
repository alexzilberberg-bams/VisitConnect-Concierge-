// Looks up which slot keys an instant booking already holds. D1 allows at most 100 bound values per query,
// so the lookup runs in batches. Pure (the database is passed in) so tests can enforce the limit.
export const HELD_BATCH = 90;
export const MAX_SLOTS = 60;
type Db = { prepare: (query: string) => { bind: (...values: unknown[]) => { all: <T>() => Promise<{ results: T[] }> } } };

export async function heldSlotKeys(db: Db, keys: string[]): Promise<Set<string>> {
  const taken = new Set<string>();
  for (let i = 0; i < keys.length; i += HELD_BATCH) {
    const batch = keys.slice(i, i + HELD_BATCH);
    const held = await db.prepare(`SELECT slot_key AS key FROM booked_slots WHERE slot_key IN (${batch.map(() => '?').join(',')})`).bind(...batch).all<{ key: string }>();
    for (const r of held.results) taken.add(r.key);
  }
  return taken;
}
