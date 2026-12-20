/**
 * Decides what an uploaded row means for the guests already on the list. Used by the upload preview (browser)
 * and by the import itself (server), so both always agree.
 *   new   a guest to add
 *   skip  already on the list
 *   fill  on the list without a usable phone number, and this row has it: the number is added to that guest
 */
export function guestMatcher(existing: { name: string; phone: string }[]) {
  const byName = new Map<string, { phones: Set<string>; missing: number }>();
  for (const g of existing) {
    const k = g.name.toLowerCase();
    const e = byName.get(k) ?? { phones: new Set<string>(), missing: 0 };
    if (g.phone) e.phones.add(g.phone); else e.missing++;
    byName.set(k, e);
  }
  return (name: string, phone: string): 'new' | 'skip' | 'fill' => {
    const e = byName.get(name.toLowerCase());
    if (!e) return 'new';
    if (!phone || e.phones.has(phone)) return 'skip';
    if (e.missing !== 1) return 'new'; // nobody to complete, or several people with this name
    e.missing = 0;
    e.phones.add(phone);
    return 'fill';
  };
}
