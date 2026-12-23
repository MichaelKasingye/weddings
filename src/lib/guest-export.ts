/** The guest list as a spreadsheet: one row per guest with every status. Used for the Excel and CSV downloads. */
import type { GuestRow } from '@/lib/guests';
import { xlsx, type Cell } from '@/lib/xlsx';

const yes = (b: unknown) => (b ? 'Yes' : 'No');
const date = (iso: string | null | undefined) => (iso ? new Date(iso) : null);

// Africa's Talking SMS is left out of the download: sent means WhatsApp or SMS from an admin's phone
const isSent = (g: GuestRow) => !!g.whatsapp || !!g.phoneSms;

/** The furthest the guest has got: one word to filter on. */
export function overallStatus(g: GuestRow): string {
  if (g.pdf) return 'Downloaded PDF';
  if (g.opens) return 'Viewed';
  if (isSent(g)) return 'Sent, not viewed';
  return 'Not sent';
}

function phoneStatus(g: GuestRow): string {
  if (g.phone) return g.phone2 ? 'Two numbers' : 'OK';
  return g.phoneRaw ? 'Check phone number' : 'No phone number';
}

function sentVia(g: GuestRow): string {
  const via = [];
  if (g.whatsapp) via.push('WhatsApp');
  if (g.phoneSms) via.push('SMS from phone');
  return via.join(', ');
}

/** [header, width in characters, value] */
const COLUMNS: [string, number, (g: GuestRow) => Cell][] = [
  ['Name', 32, (g) => g.name],
  ['Status', 17, overallStatus],
  ['Seats', 7, (g) => g.seats],
  ['Phone', 18, (g) => g.phoneDisplay || g.phoneRaw || ''],
  ['Phone 2', 18, (g) => g.phone2Display],
  ['Phone status', 19, phoneStatus],
  ['Sent', 7, (g) => yes(isSent(g))],
  ['Sent via', 24, sentVia],
  ['WhatsApp sent', 9, (g) => yes(g.whatsapp)],
  ['WhatsApp sent on', 18, (g) => date(g.whatsapp?.at)],
  ['WhatsApp sent by', 14, (g) => g.whatsapp?.byName],
  ['SMS from phone sent', 9, (g) => yes(g.phoneSms)],
  ['SMS from phone sent on', 18, (g) => date(g.phoneSms?.at)],
  ['SMS from phone sent by', 14, (g) => g.phoneSms?.byName],
  ['Viewed', 8, (g) => yes(g.opens)],
  ['Times viewed', 8, (g) => g.opens?.count ?? 0],
  ['First viewed', 18, (g) => date(g.opens?.firstAt)],
  ['Last viewed', 18, (g) => date(g.opens?.lastAt)],
  ['Downloaded PDF', 9, (g) => yes(g.pdf)],
  ['PDF downloads', 8, (g) => g.pdf?.count ?? 0],
  ['First PDF download', 18, (g) => date(g.pdf?.firstAt)],
  ['Last PDF download', 18, (g) => date(g.pdf?.lastAt)],
  ['Invitation link', 44, (g) => g.url],
  ['Added on', 18, (g) => date(g.createdAt)],
];

const table = (guests: GuestRow[]) => guests.map((g) => COLUMNS.map(([, , f]) => f(g)));

export function guestsXlsx(guests: GuestRow[]): Blob {
  const bytes = xlsx({
    sheetName: 'Guests',
    headers: COLUMNS.map(([h]) => h),
    widths: COLUMNS.map(([, w]) => w),
    rows: table(guests),
    freezeFirstColumn: true,
  });
  return new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const pad = (n: number) => String(n).padStart(2, '0');
/** 2026-12-23 14:05: sorts correctly, and Excel and Google Sheets read it as a date */
const csvDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function guestsCsv(guests: GuestRow[]): Blob {
  const esc = (v: Cell) => {
    const s = v instanceof Date ? csvDate(v) : v === null || v === undefined ? '' : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };
  const lines = [COLUMNS.map(([h]) => esc(h)).join(','), ...table(guests).map((r) => r.map(esc).join(','))];
  // the BOM makes Excel read the file as UTF-8 (names with accents)
  return new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
}
