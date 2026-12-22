/**
 * Decides what an uploaded row means for the guests already on the list. Used by the upload preview (browser)
 * and by the import itself (server), so both always agree.
 *   new   a guest to add
 *   skip  already on the list
 *   fill  on the list without a usable phone number, and this row has it: the number is added to that guest
 *   add2  on the list with this phone but no second number, and this row has one: it is added to that guest
 */
export function guestMatcher(existing: { name: string; phone: string; phone2?: string | null }[]) {
  const byName = new Map<string, { phones: Set<string>; missing: number }>();
  const has2 = new Map<string, boolean>(); // "name|phone" → already has a second number
  for (const g of existing) {
    const k = g.name.toLowerCase();
    const e = byName.get(k) ?? { phones: new Set<string>(), missing: 0 };
    if (g.phone) e.phones.add(g.phone); else e.missing++;
    if (g.phone2) e.phones.add(g.phone2);
    if (g.phone) has2.set(k + '|' + g.phone, !!g.phone2);
    byName.set(k, e);
  }
  return (name: string, phone: string, phone2 = ''): 'new' | 'skip' | 'fill' | 'add2' => {
    const e = byName.get(name.toLowerCase());
    if (!e) return 'new';
    const k = name.toLowerCase() + '|' + phone;
    if (phone && phone2 && has2.get(k) === false && !e.phones.has(phone2)) {
      has2.set(k, true);
      e.phones.add(phone2);
      return 'add2';
    }
    if (!phone || e.phones.has(phone)) return 'skip';
    if (e.missing !== 1) return 'new'; // nobody to complete, or several people with this name
    e.missing = 0;
    e.phones.add(phone);
    return 'fill';
  };
}
