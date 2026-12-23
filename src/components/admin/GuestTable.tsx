'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GuestRow } from '@/lib/guests';
import Icon from './Icon';
import { when } from '@/lib/format';
import { clearSentAction, deleteGuestsAction, resetStatusAction, type ResetWhat, markPhoneSmsSentAction, markWhatsappSentAction, sendSmsAction } from '@/app/(admin)/dashboard/actions';
import { useGuestMutation, useGuests, useSetGuests } from '@/lib/queries';

export type Filter = 'all' | 'unsent' | 'sent' | 'viewed' | 'unviewed' | 'pdf' | 'nophone';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'unsent', label: 'Not sent' },
  { key: 'sent', label: 'Sent' },
  { key: 'viewed', label: 'Viewed' },
  { key: 'unviewed', label: 'Sent, not viewed' },
  { key: 'pdf', label: 'Downloaded PDF' },
  { key: 'nophone', label: 'No phone' },
];

type Channel = 'whatsapp' | 'sms' | 'phoneSms';
const CHANNEL_LABEL: Record<Channel, string> = { whatsapp: 'WhatsApp', sms: 'the Africa’s Talking SMS', phoneSms: 'the SMS from your phone' };

const isSent = (g: GuestRow) => !!g.whatsapp || !!g.phoneSms || g.sms?.status === 'sent' || g.sms?.status === 'delivered';
const matches = (g: GuestRow, f: Filter) =>
  f === 'all' ? true : f === 'unsent' ? !isSent(g) : f === 'sent' ? isSent(g) : f === 'viewed' ? !!g.opens : f === 'pdf' ? !!g.pdf : f === 'nophone' ? !g.phone : isSent(g) && !g.opens;
const times = (n: number) => `${n}×`;

/** `to` picks the number: the guest's first one unless given. */
const waUrl = (g: GuestRow, to = g.phone) => `https://wa.me/${to.replace(/\D/g, '')}?text=${encodeURIComponent(g.whatsappText)}`;
/** Opens the phone's own Messages app with the number and text filled in ("?&body=" works on both Android and iPhone). */
const smsUrl = (g: GuestRow, to = g.phone) => `sms:${to}?&body=${encodeURIComponent(g.smsText)}`;
/** How many SMS a text costs: 160 characters fit in one, longer ones are split into parts of 153. */
const smsParts = (t: string) => (t.length <= 160 ? 1 : Math.ceil(t.length / 153));

/**
 * Where the admin was in the list (search, filter, ticked guests, the one-by-one queue, the last guest messaged, scroll).
 * Kept in this browser, so going to WhatsApp or Messages and coming back, even after the phone reloaded the
 * page, carries on at the same guest. Forgotten after 12 hours.
 */
type Queue = { ids: string[]; i: number; channel: 'whatsapp' | 'phoneSms'; paused?: boolean };
type Saved = { at: number; filter: Filter; query: string; selected: string[]; queue: Queue | null; lastId: string | null; scrollY: number };
const SAVED_FOR = 12 * 60 * 60 * 1000;
const storeKey = (me: string) => `guest-list:${me}`;
function readSaved(me: string): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(storeKey(me)) || 'null') as Saved | null;
    return s && Date.now() - s.at < SAVED_FOR ? s : null;
  } catch { return null; }
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
      <path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.08-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.06 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.48.71.31 1.26.49 1.69.63.71.22 1.36.19 1.87.12.57-.09 1.75-.72 2-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35zM12.04 21.8h-.01a9.8 9.8 0 0 1-5-1.37l-.36-.21-3.72.97.99-3.62-.23-.37a9.78 9.78 0 0 1-1.5-5.22c0-5.41 4.41-9.82 9.83-9.82 2.62 0 5.09 1.02 6.94 2.88a9.75 9.75 0 0 1 2.87 6.95c0 5.41-4.41 9.81-9.81 9.81zm8.36-18.17A11.76 11.76 0 0 0 12.04.17C5.5.17.18 5.49.18 12.03c0 2.09.55 4.13 1.59 5.93L.08 24.1l6.29-1.65a11.85 11.85 0 0 0 5.67 1.44h.01c6.53 0 11.86-5.32 11.86-11.86 0-3.17-1.23-6.15-3.47-8.39z" />
    </svg>
  );
}

export default function GuestTable({
  isSuper,
  smsReady,
  me,
  initialFilter,
}: {
  isSuper: boolean;
  smsReady: boolean;
  me: string;
  initialFilter: Filter;
}) {
  // the list lives in the React Query cache: filled by the server render, refreshed in the background
  const guests = useGuests();
  const rows = useMemo(() => guests.data ?? [], [guests.data]);
  const setRows = useSetGuests();
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [lastId, setLastId] = useState<string | null>(null);
  const restored = useRef(false);
  const scrollY = useRef(0);
  const [smsBusy, setSmsBusy] = useState<{ done: number; total: number } | null>(null);
  /** guests in the "Reset status" dialog */
  const [resetFor, setResetFor] = useState<GuestRow[] | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // come back to where the admin was (runs once, after the list is on screen)
  useEffect(() => {
    if (restored.current || !rows.length) return;
    restored.current = true;
    const s = readSaved(me);
    if (!s) return;
    const ids = new Set(rows.map((g) => g.id));
    // a filter in the address (e.g. a number clicked on the overview) wins over the saved one
    if (!new URL(window.location.href).searchParams.has('filter') && FILTERS.some((f) => f.key === s.filter)) setFilter(s.filter);
    setQuery(s.query || '');
    setSelected(new Set(s.selected.filter((id) => ids.has(id))));
    if (s.queue && s.queue.ids.length) setQueue(s.queue);
    if (s.lastId && ids.has(s.lastId)) setLastId(s.lastId);
    scrollY.current = s.scrollY || 0;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const row = s.lastId ? document.getElementById('guest-' + s.lastId) : null;
      if (row) row.scrollIntoView({ block: 'center' }); else window.scrollTo(0, scrollY.current);
    }));
  }, [rows, me]);

  // remember it whenever something changes, and the scroll position as the admin scrolls or leaves
  useEffect(() => {
    if (!restored.current) return;
    const save = () => {
      try {
        localStorage.setItem(storeKey(me), JSON.stringify({ at: Date.now(), filter, query, selected: [...selected], queue, lastId, scrollY: scrollY.current } satisfies Saved));
      } catch { /* private mode or storage full: just don't remember */ }
    };
    save();
    let t: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => { scrollY.current = window.scrollY; clearTimeout(t); t = setTimeout(save, 300); };
    const onHide = () => { if (document.visibilityState === 'hidden') { scrollY.current = window.scrollY; save(); } };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(t);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
    };
  }, [me, filter, query, selected, queue, lastId]);

  function goToLast() {
    if (!lastId) return;
    let row = document.getElementById('guest-' + lastId);
    if (!row) { setFilter('all'); setQuery(''); } // hidden by the filter or search: show everyone, then jump
    requestAnimationFrame(() => requestAnimationFrame(() => {
      row = document.getElementById('guest-' + lastId);
      row?.scrollIntoView({ block: 'center' });
    }));
  }

  // keep the address bar in step with the filter, so a refresh keeps it
  useEffect(() => {
    const u = new URL(window.location.href);
    if (filter === 'all') u.searchParams.delete('filter'); else u.searchParams.set('filter', filter);
    window.history.replaceState(null, '', u);
  }, [filter]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, rows.filter((g) => matches(g, f.key)).length])) as Record<Filter, number>, [rows]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return rows.filter((g) => matches(g, filter) && (!q || g.name.toLowerCase().includes(q) || (qDigits.length >= 3 && (g.phone.includes(qDigits.replace(/^0/, '')) || (!!g.phone2 && g.phone2.includes(qDigits.replace(/^0/, ''))) || (g.phoneRaw ?? '').replace(/\D/g, '').includes(qDigits)))));
  }, [rows, filter, query]);
  const byId = useMemo(() => new Map(rows.map((g) => [g.id, g])), [rows]);

  const allVisibleSelected = visible.length > 0 && visible.every((g) => selected.has(g.id));
  const toggleAll = () => {
    const next = new Set(selected);
    if (allVisibleSelected) visible.forEach((g) => next.delete(g.id));
    else visible.forEach((g) => next.add(g.id));
    setSelected(next);
  };
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
  };
  const selectedRows = rows.filter((g) => selected.has(g.id));
  const patch = (id: string, p: Partial<GuestRow>) => setRows((rs) => rs.map((g) => (g.id === id ? { ...g, ...p } : g)));
  const patchRows = (rs: GuestRow[], id: string, p: Partial<GuestRow>) => rs.map((g) => (g.id === id ? { ...g, ...p } : g));

  /* ---------- changes (shown at once, undone if the server refuses) ---------- */
  const markWhatsapp = useGuestMutation({
    action: (g: GuestRow) => markWhatsappSentAction(g.id),
    update: (rs, g) => patchRows(rs, g.id, { whatsapp: { at: new Date().toISOString(), byName: me } }),
    onError: setToast,
  });
  const sendPhoneSms = (g: GuestRow) => { setLastId(g.id); markPhoneSms.mutate(g); };
  const markPhoneSms = useGuestMutation({
    action: (g: GuestRow) => markPhoneSmsSentAction(g.id),
    update: (rs, g) => patchRows(rs, g.id, { phoneSms: { at: new Date().toISOString(), byName: me } }),
    onError: setToast,
  });
  const clearSent = useGuestMutation({
    action: ({ g, channel }: { g: GuestRow; channel: Channel }) => clearSentAction(g.id, channel),
    update: (rs, { g, channel }) => patchRows(rs, g.id, { [channel]: null }),
    onError: setToast,
  });
  const resetStatus = useGuestMutation({
    action: ({ ids, what }: { ids: string[]; what: ResetWhat }) => resetStatusAction(ids, what),
    update: (rs, { ids, what }) => {
      const p: Partial<GuestRow> = {
        ...(what !== 'viewed' ? { whatsapp: null, sms: null, phoneSms: null } : {}),
        ...(what !== 'sent' ? { opens: null, pdf: null } : {}),
      };
      const set = new Set(ids);
      return rs.map((g) => (set.has(g.id) ? { ...g, ...p } : g));
    },
    onSuccess: (r, { what }) => setToast(`${r.reset} guest(s) marked as ${what === 'sent' ? 'not sent' : what === 'viewed' ? 'not viewed' : 'not sent and not viewed'}`),
    onError: setToast,
  });
  function doReset(what: ResetWhat) {
    if (!resetFor?.length) return;
    resetStatus.mutate({ ids: resetFor.map((g) => g.id), what });
    if (resetFor.length > 1) setSelected(new Set());
    setResetFor(null);
  }
  const deleteGuests = useGuestMutation({
    action: (ids: string[]) => deleteGuestsAction(ids),
    update: (rs, ids) => rs.filter((g) => !ids.includes(g.id)),
    onSuccess: (r) => setToast(`${r.deleted} guest(s) deleted`),
    onError: setToast,
  });

  /* ---------- actions ---------- */
  async function copy(text: string, what = 'Link copied') {
    try { await navigator.clipboard.writeText(text); setToast(what); }
    catch { window.prompt('Copy this:', text); }
  }

  async function openWhatsApp(g: GuestRow, to = g.phone) {
    setLastId(g.id);
    window.open(waUrl(g, to), '_blank', 'noopener');
    markWhatsapp.mutate(g);
  }

  async function undo(g: GuestRow, channel: Channel) {
    if (!confirm(`Mark ${CHANNEL_LABEL[channel]} for ${g.name} as not sent?`)) return;
    clearSent.mutate({ g, channel });
  }

  /** Guests that can be messaged; says so when some are left out. */
  function withPhone(list: GuestRow[]) {
    const ok = list.filter((g) => g.phone);
    if (ok.length < list.length) setToast(`${list.length - ok.length} guest(s) left out: no phone number`);
    return ok;
  }

  async function sendSms(all: GuestRow[]) {
    const list = withPhone(all);
    if (!list.length) return;
    setLastId(list[list.length - 1].id);
    const cost = list.length === 1 ? `Send the SMS invitation to ${list[0].name} (${list[0].phoneDisplay})?` : `Send the SMS invitation to ${list.length} guests?`;
    const resend = list.filter((g) => g.sms?.status === 'sent' || g.sms?.status === 'delivered').length;
    if (!confirm(cost + (resend ? `\n\n${resend} of them already received an SMS and will get another one.` : '') + '\n\nEach SMS is charged by the SMS provider.')) return;
    setSmsBusy({ done: 0, total: list.length });
    let ok = 0, failed = 0, lastError = '';
    for (let i = 0; i < list.length; i += 20) {
      const batch = list.slice(i, i + 20);
      const r = await sendSmsAction(batch.map((g) => g.id));
      if (!r.ok) { lastError = r.error; failed += batch.length; break; }
      for (const res of r.results) {
        patch(res.id, { sms: { at: new Date().toISOString(), byName: me, status: res.ok ? 'sent' : 'failed', error: res.error ?? null } });
        if (res.ok) ok++; else { failed++; lastError = res.error || lastError; }
      }
      setSmsBusy({ done: Math.min(i + 20, list.length), total: list.length });
    }
    setSmsBusy(null);
    void guests.refetch();
    setToast(failed ? `${ok} SMS sent, ${failed} failed${lastError ? ': ' + lastError : ''}` : `${ok} SMS sent`);
  }

  function startQueue(channel: 'whatsapp' | 'phoneSms') {
    const list = withPhone(selectedRows);
    if (list.length) setQueue({ ids: list.map((g) => g.id), i: 0, channel });
  }

  async function deleteSelected() {
    const list = selectedRows;
    if (!list.length) return;
    if (!confirm(`Delete ${list.length} guest(s)? Their invitation links will stop working.`)) return;
    deleteGuests.mutate(list.map((g) => g.id));
    setSelected(new Set());
  }

  /** Excel or CSV of the ticked guests, or of every guest when none are ticked (the file has its own filters). */
  async function download(kind: 'xlsx' | 'csv') {
    const list = selectedRows.length ? selectedRows : rows;
    if (!list.length) return;
    const { guestsXlsx, guestsCsv } = await import('@/lib/guest-export');
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(kind === 'xlsx' ? guestsXlsx(list) : guestsCsv(list));
    a.download = `guest-list-${stamp}${selectedRows.length ? '-selected' : ''}.${kind}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    setToast(`${list.length} guest(s) downloaded as ${kind === 'xlsx' ? 'Excel' : 'CSV'}`);
  }

  /* ---------- one-by-one sender (WhatsApp, or SMS from the admin's phone) ---------- */
  const current = queue ? byId.get(queue.ids[queue.i]) : undefined;
  const viaPhone = queue?.channel === 'phoneSms';
  const already = current && (viaPhone ? current.phoneSms : current.whatsapp);
  const queueText = current ? (viaPhone ? current.smsText : current.whatsappText) : '';
  const nextInQueue = () => setQueue((q) => (q ? { ...q, i: q.i + 1 } : q));

  return (
    <div className="space-y-4">
      {/* search + filters */}
      <div className="flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
        <div className="relative md:w-72">
          <Icon name="search" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 subtle pointer-events-none" />
          <input className="input pl-9" type="search" placeholder="Search name or phone…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search guests" />
        </div>
        <div className="tabs" role="tablist" aria-label="Filter guests">
          {FILTERS.map((f) => (
            <button key={f.key} role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)} className="tab">
              {f.label} <span className="count">{counts[f.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {guests.isError && rows.length > 0 && (
        <p className="alert alert-warn" role="status">Couldn’t refresh the list ({guests.error.message}). Showing the last copy; it will try again.</p>
      )}

      {/* the list */}
      <div className="panel">
        {/* toolbar (stays in view while scrolling the list) */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b sticky top-14 lg:top-0 z-10 rounded-t-lg" style={{ borderColor: 'var(--line)', background: 'var(--panel)' }}>
          <label className="flex items-center gap-2.5 text-[13px] font-medium mr-2 cursor-pointer select-none">
            <input type="checkbox" className="w-4 h-4" checked={allVisibleSelected} onChange={toggleAll} disabled={!visible.length} />
            {selected.size ? `${selected.size} selected` : <span className="muted">Select all</span>}
          </label>
          <button className="btn btn-sm btn-wa" disabled={!selected.size} onClick={() => startQueue('whatsapp')}>
            <WhatsAppIcon /> Send on WhatsApp
          </button>
          <button className="btn btn-sm" disabled={!selected.size} onClick={() => startQueue('phoneSms')} title="Opens your phone’s Messages app for each guest in turn. You press send.">
            <Icon name="phone" /> SMS from my phone
          </button>
          {smsReady && (
            <button className="btn btn-sm" disabled={!selected.size || !!smsBusy} onClick={() => sendSms(selectedRows)} title="Sent automatically by Africa’s Talking, charged to that account">
              <Icon name="message" /> {smsBusy ? `Sending ${smsBusy.done}/${smsBusy.total}…` : 'SMS via Africa’s Talking'}
            </button>
          )}
          <button className="btn btn-sm" disabled={!selected.size} onClick={() => setResetFor(selectedRows)} title="Mark the selected guests as not sent or not viewed">
            <Icon name="reset" /> Reset status
          </button>
          <button className="btn btn-sm" onClick={() => download('xlsx')} disabled={!rows.length} title={selected.size ? 'Download the selected guests as an Excel sheet with every status, with filters' : 'Download every guest as an Excel sheet with every status, with filters (also opens in Google Sheets)'}><Icon name="download" /> Excel</button>
          <button className="btn btn-sm" onClick={() => download('csv')} disabled={!rows.length} title={selected.size ? 'Download the selected guests as CSV' : 'Download every guest as CSV'}><Icon name="download" /> CSV</button>
          {isSuper && <button className="btn btn-sm btn-danger" disabled={!selected.size} onClick={deleteSelected}><Icon name="trash" /> Delete</button>}
          {selected.size > 0 && <button className="btn btn-sm btn-ghost" onClick={() => setSelected(new Set())}>Clear</button>}
          {lastId && byId.get(lastId) && (
            <button className="btn btn-sm btn-ghost ml-auto" onClick={goToLast} title="Scroll back to the last guest you sent to">
              <Icon name="arrowLeft" /> Back to {byId.get(lastId)!.name}
            </button>
          )}
          {queue?.paused && (
            <span className="flex items-center gap-1">
              <button className="btn btn-sm btn-primary" onClick={() => setQueue({ ...queue, paused: false })} title="Carry on with the guests you were sending to">
                Continue {queue.channel === 'phoneSms' ? 'SMS' : 'WhatsApp'}: guest {Math.min(queue.i + 1, queue.ids.length)} of {queue.ids.length}
              </button>
              <button className="btn btn-sm btn-ghost px-2" onClick={() => setQueue(null)} aria-label="End this sending round" title="End this sending round">✕</button>
            </span>
          )}
        </div>

        {visible.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="font-medium">{rows.length ? 'No guests match.' : 'No guests yet'}</p>
            {!rows.length && isSuper && (
              <>
                <p className="muted mt-1">Upload your guest list to create everyone’s personal link.</p>
                <Link href="/dashboard/upload" className="btn btn-primary mt-5"><Icon name="upload" /> Upload the guest list</Link>
              </>
            )}
            {!rows.length && !isSuper && <p className="muted mt-1">The super admin hasn’t added the guest list yet.</p>}
          </div>
        ) : (
          <ul className="divide">
            {visible.map((g) => (
              <li key={g.id} id={'guest-' + g.id} className="guest-row flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 scroll-mt-32"
                style={g.id === lastId ? { background: '#FFFBEB', boxShadow: 'inset 3px 0 0 #F59E0B' } : selected.has(g.id) ? { background: '#FAFAFA' } : undefined}>
                <input type="checkbox" className="w-4 h-4" checked={selected.has(g.id)} onChange={() => toggle(g.id)} aria-label={`Select ${g.name}`} />
                <div className="flex-1 min-w-[12rem]">
                  <p className="font-medium leading-snug">
                    {g.name} {g.id === lastId && <span className="chip chip-warn ml-1 align-middle">Last sent</span>} <span className="subtle text-xs font-normal ml-1">{g.seats} {g.seats === 1 ? 'seat' : 'seats'}</span>
                  </p>
                  {g.phone && <p className="muted text-[13px] tabular-nums">{g.phoneDisplay}{g.phone2 && <> · {g.phone2Display}</>}</p>}
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {!g.phone && <span className="chip chip-bad"><span className="dot" />{g.phoneRaw ? `Check phone number: ${g.phoneRaw}` : 'No phone number'}</span>}
                    {g.whatsapp && (
                      <span className="chip chip-ok" title={`Sent by ${g.whatsapp.byName}`}>
                        <span className="dot" />WhatsApp · {when(g.whatsapp.at)} · {g.whatsapp.byName}
                        <button className="ml-0.5 opacity-60 hover:opacity-100" onClick={() => undo(g, 'whatsapp')} aria-label={`Mark WhatsApp for ${g.name} as not sent`} title="Mark as not sent">✕</button>
                      </span>
                    )}
                    {g.sms && (
                      <span className={'chip ' + (g.sms.status === 'failed' ? 'chip-bad' : 'chip-ok')} title={g.sms.error || `Sent by ${g.sms.byName}`}>
                        <span className="dot" />Africa’s Talking SMS {g.sms.status} · {when(g.sms.at)}
                        <button className="ml-0.5 opacity-60 hover:opacity-100" onClick={() => undo(g, 'sms')} aria-label={`Clear the SMS status for ${g.name}`} title="Clear">✕</button>
                      </span>
                    )}
                    {g.phoneSms && (
                      <span className="chip chip-ok" title={`Sent from ${g.phoneSms.byName}’s phone`}>
                        <span className="dot" />SMS from phone · {when(g.phoneSms.at)} · {g.phoneSms.byName}
                        <button className="ml-0.5 opacity-60 hover:opacity-100" onClick={() => undo(g, 'phoneSms')} aria-label={`Mark the SMS from your phone for ${g.name} as not sent`} title="Mark as not sent">✕</button>
                      </span>
                    )}
                    {!g.whatsapp && !g.sms && !g.phoneSms && <span className="chip chip-muted"><span className="dot" />Not sent</span>}
                    {g.opens ? (
                      <Link href={`/dashboard/guests/${g.id}/history`} className="chip chip-info" title={`First viewed ${when(g.opens.firstAt)}, last ${when(g.opens.lastAt)}. Click for the full history.`}>
                        <span className="dot" />Viewed {times(g.opens.count)} · {when(g.opens.lastAt)}
                      </Link>
                    ) : isSent(g) ? (
                      <span className="chip chip-warn"><span className="dot" />Not viewed yet</span>
                    ) : null}
                    {g.pdf && (
                      <Link href={`/dashboard/guests/${g.id}/history`} className="chip chip-info" title={`First downloaded ${when(g.pdf.firstAt)}, last ${when(g.pdf.lastAt)}. Click for the full history.`}>
                        <Icon name="download" size={12} />PDF {times(g.pdf.count)} · {when(g.pdf.lastAt)}
                      </Link>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!g.phone && isSuper && <Link className="btn btn-sm" href={`/dashboard/guests/${g.id}`}><Icon name="plus" /> {g.phoneRaw ? 'Correct phone number' : 'Add phone number'}</Link>}
                  {g.phone && <button className="btn btn-sm btn-wa" onClick={() => openWhatsApp(g)} title={`Open WhatsApp with the invitation for ${g.name}`}>
                    <WhatsAppIcon /> WhatsApp
                  </button>}
                  {g.phone && <a className="btn btn-sm" href={smsUrl(g)} onClick={() => sendPhoneSms(g)} title={`Open your phone’s Messages app with the invitation for ${g.name}`}><Icon name="phone" /> SMS (phone)</a>}
                  {g.phone2 && (
                    <span className="inline-flex items-center gap-1 rounded-md border px-1 py-0.5" style={{ borderColor: 'var(--line)' }} title={`Second number: ${g.phone2Display}`}>
                      <span className="subtle text-[11px] px-1">2nd</span>
                      <button className="btn btn-sm btn-wa px-2" onClick={() => openWhatsApp(g, g.phone2)} aria-label={`WhatsApp ${g.name} on ${g.phone2Display}`} title={`WhatsApp on ${g.phone2Display}`}><WhatsAppIcon /></button>
                      <a className="btn btn-sm px-2" href={smsUrl(g, g.phone2)} onClick={() => sendPhoneSms(g)} aria-label={`SMS ${g.name} on ${g.phone2Display} from your phone`} title={`SMS from your phone to ${g.phone2Display}`}><Icon name="phone" /></a>
                    </span>
                  )}
                  {smsReady && g.phone && <button className="btn btn-sm" disabled={!!smsBusy} onClick={() => sendSms([g])} title="Sent automatically by Africa’s Talking"><Icon name="message" /> SMS (Africa’s Talking)</button>}
                  <button className="btn btn-sm" onClick={() => copy(g.url)} title={g.url}><Icon name="copy" /> Copy link</button>
                  <a className="btn btn-sm px-2" href={g.path} target="_blank" rel="noopener" title="View invitation" aria-label={`View the invitation for ${g.name}`}><Icon name="external" /></a>
                  {(isSent(g) || g.sms || (isSuper && (g.opens || g.pdf))) && (
                    <button className="btn btn-sm px-2" onClick={() => setResetFor([g])} title="Reset status: not sent / not viewed" aria-label={`Reset the status of ${g.name}`}><Icon name="reset" /></button>
                  )}
                  <Link className="btn btn-sm px-2" href={`/dashboard/guests/${g.id}/history`} title="History: views and PDF downloads" aria-label={`History for ${g.name}`}><Icon name="eye" /></Link>
                  {isSuper && <Link className="btn btn-sm px-2" href={`/dashboard/guests/${g.id}`} title="Edit" aria-label={`Edit ${g.name}`}><Icon name="pencil" /></Link>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* one-by-one sender for the selected guests */}
      {queue && !queue.paused && (
        <div className="fixed inset-0 z-50 grid place-items-center p-4" style={{ background: 'rgba(24,24,27,.4)' }} role="dialog" aria-modal="true" aria-labelledby="wa-title">
          <div className="panel w-full max-w-md p-5" style={{ boxShadow: '0 24px 64px rgba(0,0,0,.18)', borderColor: 'var(--line-strong)' }}>
            {current ? (
              <>
                <p className="subtle text-xs font-medium">Guest {queue.i + 1} of {queue.ids.length}</p>
                <h2 id="wa-title" className="text-lg font-semibold mt-1">{current.name}</h2>
                <p className="muted tabular-nums">{current.phoneDisplay}{current.phone2 && <> · {current.phone2Display}</>}</p>
                {already && <p className="chip chip-warn mt-2">Already sent {viaPhone ? 'by SMS' : 'on WhatsApp'} {when(already.at)} by {already.byName}</p>}
                <p className="text-[13px] mt-3 p-3 rounded-md whitespace-pre-wrap border" style={{ background: 'var(--bg)', borderColor: 'var(--line)' }}>{queueText}</p>
                {viaPhone ? (
                  <p className="subtle text-xs mt-2">
                    {queueText.length} characters ({smsParts(queueText)} SMS). Your Messages app opens with this message ready, sent from your own phone and airtime.
                    Press send there, then come back here for the next guest. On a computer this button may do nothing: open the dashboard on your phone.
                  </p>
                ) : (
                  <p className="subtle text-xs mt-2">WhatsApp opens with this message ready. Press send there, then come back here for the next guest.</p>
                )}
                {current.phone2 && <p className="subtle text-xs mt-2">This guest has two numbers: send to one or both, then press Next.</p>}
                <div className="flex flex-wrap gap-2 mt-4">
                  {(current.phone2 ? [current.phone, current.phone2] : [current.phone]).map((to, n) => {
                    const two = !!current.phone2;
                    const label = two ? (n ? current.phone2Display : current.phoneDisplay) : '';
                    return viaPhone ? (
                      <a key={to} className={'btn flex-1 ' + (n ? '' : 'btn-primary')} autoFocus={!n} href={smsUrl(current, to)} onClick={() => { sendPhoneSms(current); if (!two) nextInQueue(); }}>
                        <Icon name="phone" /> {two ? label : 'Open Messages'}
                      </a>
                    ) : (
                      <button key={to} className={'btn flex-1 ' + (n ? '' : 'btn-primary')} autoFocus={!n} onClick={async () => { await openWhatsApp(current, to); if (!two) nextInQueue(); }}>
                        <WhatsAppIcon /> {two ? label : 'Open WhatsApp'}
                      </button>
                    );
                  })}
                  <button className="btn" onClick={nextInQueue}>{current.phone2 ? 'Next' : 'Skip'}</button>
                  <button className="btn" onClick={() => setQueue({ ...queue, paused: true })} title="Close this; carry on later with Continue">Pause</button>
                </div>
              </>
            ) : (
              <>
                <h2 id="wa-title" className="text-lg font-semibold">All done</h2>
                <p className="muted mt-1">You went through all {queue.ids.length} selected guests.</p>
                <button className="btn btn-primary mt-4 w-full" onClick={() => { setQueue(null); setSelected(new Set()); }}>Close</button>
              </>
            )}
          </div>
        </div>
      )}

      {/* put guests back to not sent / not viewed */}
      {resetFor && (
        <div className="fixed inset-0 z-50 grid place-items-center p-4" style={{ background: 'rgba(24,24,27,.4)' }} role="dialog" aria-modal="true" aria-labelledby="reset-title" onClick={(e) => { if (e.target === e.currentTarget) setResetFor(null); }}>
          <div className="panel w-full max-w-md p-5" style={{ boxShadow: '0 24px 64px rgba(0,0,0,.18)', borderColor: 'var(--line-strong)' }}>
            <h2 id="reset-title" className="text-lg font-semibold">Reset status</h2>
            <p className="muted mt-1">{resetFor.length === 1 ? resetFor[0].name : `${resetFor.length} selected guests`}</p>
            <div className="grid gap-2 mt-4">
              <button className="btn justify-start text-left h-auto py-2 whitespace-normal w-full" autoFocus onClick={() => doReset('sent')}>
                <span><b>Not sent</b><br /><span className="subtle text-xs font-normal">Clears WhatsApp, SMS from phone and Africa’s Talking SMS, e.g. when the message didn’t go out. Views are kept.</span></span>
              </button>
              {isSuper && (
                <>
                  <button className="btn justify-start text-left h-auto py-2 whitespace-normal w-full" onClick={() => doReset('viewed')}>
                    <span><b>Not viewed</b><br /><span className="subtle text-xs font-normal">Clears the views and PDF downloads and deletes their history. “Sent” is kept.</span></span>
                  </button>
                  <button className="btn btn-danger justify-start text-left h-auto py-2 whitespace-normal w-full" onClick={() => { if (confirm(`Put ${resetFor.length === 1 ? resetFor[0].name : resetFor.length + ' guests'} back to the start: not sent and not viewed? The view history is deleted.`)) doReset('all'); }}>
                    <span><b>Back to the start</b><br /><span className="text-xs font-normal opacity-80">Not sent and not viewed, as if just added. The invitation link stays the same.</span></span>
                  </button>
                </>
              )}
              <button className="btn btn-ghost" onClick={() => setResetFor(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-md text-[13px] font-medium max-w-[calc(100vw-32px)] text-center border" style={{ background: 'var(--ink)', color: '#fff', borderColor: 'var(--ink)', boxShadow: '0 12px 32px rgba(0,0,0,.2)' }} role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
