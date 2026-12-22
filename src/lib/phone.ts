import { parsePhoneNumberFromString } from 'libphonenumber-js';

/**
 * Turns any way of writing a phone number into the international form (+256772123456, +447911123456).
 *   - With + (or 00) and a country code, any country works: +44 7911 123456, 0044 7911 123456, +1 415 555 2671.
 *     A number our phone library doesn't know yet is still kept if it has 8 to 15 digits (the international limit).
 *   - Without a country code it's read as Ugandan: 0772 123456, 772123456, 256772123456.
 *   - Two numbers in one cell ("0772 123456 / 0701 234567"): the first one that works is used.
 */
export function normalizePhone(raw: string): string | null {
  return phonesIn(raw)[0] ?? null;
}

/** Every different number in a cell, in order: "0772 123456 / 0701 234567" → both. */
export function phonesIn(raw: string): string[] {
  const out: string[] = [];
  for (const part of String(raw ?? '').split(/[\/,;|&\n]|\bor\b/i)) {
    const phone = normalizeOne(part);
    if (phone && !out.includes(phone)) out.push(phone);
  }
  return out;
}

/** The message to show when normalizePhone gives up. */
export const PHONE_HELP =
  'Write it with + and the country code (e.g. +256 772 123456 or +44 7911 123456), or as a Ugandan number starting with 0 (0772 123456).';

function normalizeOne(raw: string): string | null {
  // NFKC: a full-width ＋ or digit becomes a normal one; \p{Cf}: invisible marks copied along from WhatsApp or contacts
  const s = raw.normalize('NFKC').replace(/\p{Cf}/gu, '').trim();
  if (!s) return null;
  const international = /^(\+|00)/.test(s);
  let digits = s.replace(/\(0\)/g, '').replace(/\D/g, '');
  if (s.startsWith('00')) digits = digits.slice(2);
  if (!digits) return null;

  if (!international) {
    if (/^0[1-9]\d{8}$/.test(digits)) return '+256' + digits.slice(1); // 0772 123456, even with a prefix newer than our library
    if (/^[1-9]\d{8}$/.test(digits)) return '+256' + digits; // 772123456 (the 0 dropped, e.g. by Excel)
    if (/^256[1-9]\d{8}$/.test(digits)) return '+' + digits; // 256772123456
    if (digits.startsWith('0')) {
      const ug = parsePhoneNumberFromString(digits, 'UG');
      return ug && ug.isValid() ? ug.number : null;
    }
    const p = parsePhoneNumberFromString('+' + digits); // 447911123456: a country code without the +
    return p && p.isValid() ? p.number : null;
  }

  if (digits.startsWith('0')) return null; // no country code starts with 0
  if (/^2560\d{9}$/.test(digits)) digits = '256' + digits.slice(4); // +256 0772 123456
  const p = parsePhoneNumberFromString('+' + digits);
  if (p && p.isValid()) return p.number;
  if (digits.startsWith('256')) return /^256[1-9]\d{8}$/.test(digits) ? '+' + digits : null; // Ugandan: 9 digits after 256
  if (p && p.isPossible()) return p.number; // right length for that country (also drops a national 0: +44 07911…)
  return digits.length >= 8 && digits.length <= 15 ? '+' + digits : null;
}

/** +256772123456 → +256 772 123456 */
export function formatPhone(e164: string): string {
  const p = parsePhoneNumberFromString(e164);
  return p ? p.formatInternational() : e164;
}

/** Digits only, for wa.me links. */
export const waDigits = (e164: string) => e164.replace(/\D/g, '');
