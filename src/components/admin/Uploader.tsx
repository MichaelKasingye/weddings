'use client';

import Link from 'next/link';
import { useState } from 'react';
import Papa from 'papaparse';
import { normalizePhone, phonesIn, formatPhone } from '@/lib/phone';
import { guestMatcher } from '@/lib/guest-match';
import { defaultSeats } from '@/lib/wedding';
import { importGuestsAction, type ImportResult } from '@/app/(admin)/dashboard/actions';

type Parsed = { row: number; name: string; phoneRaw: string; phone2Raw: string; seatsRaw: string };
type Checked = Parsed & { phone: string | null; phone2: string | null; seats: number | null; status: 'ok' | 'warn' | 'nophone' | 'skip' | 'error'; note: string };

const HEAD_NAME = /name|guest|invitee/i;
const HEAD_PHONE = /phone|number|tel|mobile|cell|contact|whatsapp/i;
/** "Phone 2", "Second phone", "Other number", "Alt. contact"… */
const HEAD_PHONE2 = /(phone|number|tel|mobile|cell|contact|whatsapp)\W*(2|ii|two)\b|\b(2nd|second|other|alt|alternative|another)\b/i;
const HEAD_SEATS = /seat|invites?$|count|people|pax|admit/i;
const HEAD_TITLE = /^(title|salutation|prefix)$/i;

/** Finds the name / phone / seats columns (from the header row if there is one). */
function toRows(table: unknown[][]): Parsed[] {
  const rows = table.map((r) => r.map((c) => (c == null ? '' : String(c).trim()))).filter((r) => r.some(Boolean));
  if (!rows.length) return [];
  const head = rows[0];
  const hasHeader = head.some((c) => HEAD_NAME.test(c) || HEAD_PHONE.test(c)) && !head.some((c) => normalizePhone(c));
  let iTitle = -1, iName = 0, iPhone = 1, iPhone2 = -1, iSeats = 2;
  if (hasHeader) {
    iTitle = head.findIndex((c) => HEAD_TITLE.test(c));
    iName = head.findIndex((c) => HEAD_NAME.test(c) && !HEAD_PHONE.test(c));
    if (iName < 0) iName = head.findIndex((c) => HEAD_NAME.test(c));
    iPhone = head.findIndex((c, i) => i !== iName && HEAD_PHONE.test(c) && !HEAD_PHONE2.test(c));
    iPhone2 = head.findIndex((c, i) => i !== iName && i !== iPhone && HEAD_PHONE.test(c) && HEAD_PHONE2.test(c));
    if (iPhone < 0 && iPhone2 >= 0) { iPhone = iPhone2; iPhone2 = -1; }
    iSeats = head.findIndex((c, i) => i !== iName && i !== iPhone && i !== iPhone2 && HEAD_SEATS.test(c));
    if (iName < 0) iName = 0;
    if (iPhone < 0) {
      // no phone heading: try the column beside the name, unless it's clearly something else
      const beside = iName === 1 ? 0 : 1;
      if (beside !== iSeats && beside !== iTitle) iPhone = beside;
    }
  }
  return rows.slice(hasHeader ? 1 : 0).map((r, i) => {
    const title = iTitle >= 0 ? r[iTitle] || '' : '';
    const name = [title, r[iName] || ''].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    // no header: name, phone, (second phone,) seats
    const second = !hasHeader && phonesIn(r[2] || '').length > 0;
    return {
      row: i + 1, name,
      phoneRaw: iPhone >= 0 ? r[iPhone] || '' : '',
      phone2Raw: hasHeader ? (iPhone2 >= 0 ? r[iPhone2] || '' : '') : second ? r[2] : '',
      seatsRaw: second ? r[3] || '' : iSeats >= 0 ? r[iSeats] || '' : '',
    };
  });
}

function check(rows: Parsed[], existing: { name: string; phone: string; phone2?: string }[]): Checked[] {
  const match = guestMatcher(existing), existingPhones = new Set(existing.flatMap((g) => [g.phone, g.phone2 || '']).filter(Boolean));
  const seenKey = new Set<string>(), phoneCount = new Map<string, number>();
  const out = rows.map((r): Checked => {
    // both columns together: two numbers in one cell, or only the second column filled in, still work
    const found = [...phonesIn(r.phoneRaw), ...phonesIn(r.phone2Raw)].filter((p, i, a) => a.indexOf(p) === i);
    const phone = found[0] ?? null, phone2 = found[1] ?? null;
    const bad2 = !!r.phone2Raw && !phonesIn(r.phone2Raw).length;
    const seatsNum = r.seatsRaw ? Number(r.seatsRaw) : defaultSeats(r.name);
    const seats = Number.isInteger(seatsNum) && seatsNum >= 1 && seatsNum <= 20 ? seatsNum : null;
    const base = { ...r, phone, phone2, seats };
    if (!r.name) return { ...base, status: 'error', note: 'Name is missing' };
    if (r.name.length > 80) return { ...base, status: 'error', note: 'Name is too long (80 characters at most)' };
    if (seats === null) return { ...base, status: 'error', note: 'Seats must be a number from 1 to 20' };
    const key = [r.name.toLowerCase(), phone ?? '', phone ? '' : r.phoneRaw].join('|');
    if (seenKey.has(key)) return { ...base, status: 'skip', note: 'Appears twice in this file' };
    seenKey.add(key);
    const m = match(r.name, phone ?? '', phone2 ?? '');
    if (m === 'add2') return { ...base, status: 'ok', note: 'Adds the second number' };
    if (m === 'skip') return { ...base, status: 'skip', note: 'Already on the guest list' };
    if (!phone) return { ...base, status: 'nophone', note: r.phoneRaw ? 'Check phone number' : 'No phone number' };
    phoneCount.set(phone, (phoneCount.get(phone) || 0) + 1);
    if (bad2) return { ...base, status: 'warn', note: 'Second number can’t be read, left out' };
    return { ...base, status: 'ok', note: m === 'fill' ? 'Adds the missing phone number' : '' };
  });
  // the same number for different names is allowed (e.g. one phone for a family), but worth a look
  for (const c of out) {
    if (c.status !== 'ok' || !c.phone || c.note) continue;
    if ((phoneCount.get(c.phone) || 0) > 1) { c.status = 'warn'; c.note = 'Same phone as another guest in this file'; }
    else if (existingPhones.has(c.phone)) { c.status = 'warn'; c.note = 'Same phone as a guest already on the list'; }
  }
  return out;
}

const TEMPLATE = 'Name,Phone,Phone 2,Seats\r\nMr. & Mrs. John Doe,0772 123456,0782 345678,2\r\nDr. Sarah Kato,+256 701 234567,,1\r\nMs. Grace Namuli,0756123456,+44 7911 123456,\r\nMr. Peter Okello,,,\r\n';

export default function Uploader({ existing }: { existing: { name: string; phone: string; phone2?: string }[] }) {
  const [fileName, setFileName] = useState('');
  const [paste, setPaste] = useState('');
  const [rows, setRows] = useState<Checked[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function onFile(file: File | undefined) {
    setError(''); setResult(null); setRows(null);
    if (!file) return;
    setFileName(file.name);
    try {
      let table: unknown[][];
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import('read-excel-file/browser');
        table = (await readSheet(file)) as unknown[][];
      } else if (/\.(csv|txt|tsv)$/i.test(file.name)) {
        table = Papa.parse<string[]>(await file.text(), { skipEmptyLines: true }).data;
      } else {
        setError('Please choose an Excel (.xlsx) or CSV file. In Excel: File → Save As → Excel Workbook or CSV.');
        return;
      }
      const parsed = toRows(table);
      if (!parsed.length) { setError('The file has no rows.'); return; }
      setRows(check(parsed, existing));
    } catch (e) {
      setError('Could not read the file: ' + (e instanceof Error ? e.message : 'unknown error'));
    }
  }

  function onPaste() {
    setError(''); setResult(null); setFileName('');
    const table = Papa.parse<string[]>(paste.trim(), { skipEmptyLines: true, delimiter: '' }).data;
    const parsed = toRows(table);
    if (!parsed.length) { setError('Nothing to read. Paste one guest per line: name, phone, seats.'); return; }
    setRows(check(parsed, existing));
  }

  async function onImport() {
    if (!rows) return;
    const toSend = rows.filter((r) => r.status === 'ok' || r.status === 'warn' || r.status === 'nophone');
    if (!toSend.length) return;
    setBusy(true);
    const r = await importGuestsAction(toSend.map((x) => ({ name: x.name, phone: x.phone ?? x.phoneRaw, phone2: x.phone2 ?? '', seats: x.seats })));
    setBusy(false);
    setResult(r);
    if (r.ok) setRows(null);
  }

  const counts = rows ? { ok: rows.filter((r) => r.status === 'ok').length, warn: rows.filter((r) => r.status === 'warn').length, nophone: rows.filter((r) => r.status === 'nophone').length, skip: rows.filter((r) => r.status === 'skip').length, error: rows.filter((r) => r.status === 'error').length } : null;
  const ready = counts ? counts.ok + counts.warn + counts.nophone : 0;

  return (
    <div className="space-y-4">
      {result?.ok && (
        <div className="alert alert-ok">
          <p className="font-semibold">{result.added} guest(s) added, each with their own invitation link.</p>
          {result.completed > 0 && <p className="text-sm mt-1">{result.completed} guest(s) already on the list got their missing phone number.</p>}
          {result.secondAdded > 0 && <p className="text-sm mt-1">{result.secondAdded} guest(s) already on the list got their second number.</p>}
          {result.skipped.length > 0 && <p className="text-sm mt-1">{result.skipped.length} skipped: {result.skipped.slice(0, 5).map((s) => `${s.name || 'row ' + s.row} (${s.reason})`).join('; ')}{result.skipped.length > 5 ? '…' : ''}</p>}
          <Link href="/dashboard/guests" className="btn btn-sm btn-primary mt-3">Go to the guest list</Link>
        </div>
      )}
      {result && !result.ok && <p className="alert alert-bad">{result.error}</p>}
      {error && <p className="alert alert-bad">{error}</p>}

      <section className="panel p-5 space-y-3">
        <h2 className="font-semibold">1. Choose the file</h2>
        <p className="muted text-sm">
          An Excel (.xlsx) or CSV file with a <b>Name</b> column and a <b>Phone</b> column. For guests with two numbers, add a <b>Phone 2</b> column (or put both numbers in one cell, like “0772 123456 / 0701 234567”). Guests without a phone number are added too, and you can fill it in later. A <b>Seats</b> column is optional
          (empty = 2 for “Mr. &amp; Mrs.”, otherwise 1). Phone numbers can be written any way: 0772 123456, +256 772 123456, or any country with + and its code (+44 7911 123456).
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="btn btn-primary cursor-pointer">
            Choose file…
            <input type="file" accept=".xlsx,.csv,.txt,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {fileName && <span className="text-sm muted">{fileName}</span>}
          <a className="btn btn-sm" href={'data:text/csv;charset=utf-8,' + encodeURIComponent(TEMPLATE)} download="guest-list-template.csv">Download a template</a>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer muted">…or paste the list</summary>
          <textarea className="input mt-2 font-mono text-xs" rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Mr. & Mrs. John Doe, 0772 123456, 2\nDr. Sarah Kato, 0701 234567, 0756 123456, 1'} />
          <button className="btn btn-sm mt-2" onClick={onPaste} disabled={!paste.trim()}>Read the pasted list</button>
        </details>
      </section>

      {rows && counts && (
        <section className="panel p-5 space-y-3">
          <h2 className="font-semibold">2. Check and add</h2>
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="chip chip-ok">{counts.ok} ready</span>
            {counts.warn > 0 && <span className="chip chip-warn">{counts.warn} ready, worth a look</span>}
            {counts.nophone > 0 && <span className="chip chip-warn">{counts.nophone} added without a usable phone number</span>}
            {counts.skip > 0 && <span className="chip chip-muted">{counts.skip} skipped (duplicates)</span>}
            {counts.error > 0 && <span className="chip chip-bad">{counts.error} with problems (not added)</span>}
          </div>
          <div className="overflow-x-auto max-h-[28rem] overflow-y-auto rounded-md border" style={{ borderColor: 'var(--line)' }}>
            <table className="table">
              <thead className="sticky top-0" style={{ background: 'var(--panel)' }}>
                <tr><th>#</th><th>Name on invitation</th><th>Phone</th><th>Phone 2</th><th>Seats</th><th>Status</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.row} style={r.status === 'error' ? { background: 'var(--bad-bg)' } : r.status === 'skip' ? { opacity: 0.55 } : undefined}>
                    <td className="muted tabular-nums">{r.row}</td>
                    <td>{r.name || <span className="muted">—</span>}</td>
                    <td className="tabular-nums whitespace-nowrap">{r.phone ? formatPhone(r.phone) : <span style={{ color: 'var(--bad)' }}>{r.phoneRaw || '—'}</span>}</td>
                    <td className="tabular-nums whitespace-nowrap">{r.phone2 ? formatPhone(r.phone2) : r.phone2Raw && !phonesIn(r.phone2Raw).length ? <span style={{ color: 'var(--bad)' }}>{r.phone2Raw}</span> : <span className="muted">—</span>}</td>
                    <td className="tabular-nums">{r.seats ?? r.seatsRaw}</td>
                    <td>
                      {r.status === 'ok' && <span className="chip chip-ok">{r.note || 'Ready'}</span>}
                      {(r.status === 'warn' || r.status === 'nophone') && <span className="chip chip-warn">{r.note}</span>}
                      {r.status === 'skip' && <span className="chip chip-muted">{r.note}</span>}
                      {r.status === 'error' && <span className="chip chip-bad">{r.note}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {counts.error > 0 && <p className="muted text-sm">Rows with problems are left out. Fix them in the file and upload it again; guests already added are skipped automatically.</p>}
          {counts.nophone > 0 && <p className="muted text-sm">Guests without a usable phone number get their invitation link too, and are marked on the guest list. Add the number there, or fill it in in the file and upload it again.</p>}
          <div className="flex gap-2">
            <button className="btn btn-primary" onClick={onImport} disabled={!ready || busy}>{busy ? 'Adding…' : `Add ${ready} guest${ready === 1 ? '' : 's'}`}</button>
            <button className="btn" onClick={() => setRows(null)} disabled={busy}>Cancel</button>
          </div>
        </section>
      )}
    </div>
  );
}
