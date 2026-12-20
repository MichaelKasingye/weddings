import { parsePhoneNumberFromString } from 'libphonenumber-js';

/**
 * Turns any way of writing a phone number into the international form (+256772123456).
 * Numbers without a country code are read as Ugandan: 0772 123456, 772123456, 256772123456 all work.
 * Two numbers in one cell ("0772 123456 / 0701 234567"): the first one that works is used.
 */
export function normalizePhone(raw: string): string | null {
  for (const part of String(raw ?? '').split(/[\/,;|&\n]|\bor\b/i)) {
    const phone = normalizeOne(part);
    if (phone) return phone;
  }
  return null;
}

function normalizeOne(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  // 0 and nine more digits is always taken as a Ugandan number, even if its prefix is newer than our phone library
  const local = s.replace(/[\s().'’-]/g, '');
  if (/^0[1-9]\d{8}$/.test(local)) return '+256' + local.slice(1);
  s = s.replace(/^00/, '+');
  // "256772…" without the plus
  if (/^256\d{9}$/.test(s.replace(/\D/g, '')) && !s.startsWith('+')) s = '+' + s.replace(/\D/g, '');
  const p = parsePhoneNumberFromString(s, 'UG');
  return p && p.isValid() ? p.number : null;
}

/** +256772123456 → +256 772 123456 */
export function formatPhone(e164: string): string {
  const p = parsePhoneNumberFromString(e164);
  return p ? p.formatInternational() : e164;
}

/** Digits only, for wa.me links. */
export const waDigits = (e164: string) => e164.replace(/\D/g, '');
