'use server';

import { revalidatePath } from 'next/cache';
import { ObjectId } from 'mongodb';
import { col, type GuestDoc } from '@/lib/db';
import { assertUser, checkUsername, endAllSessions, logActivity, MAX_SUPER_ADMINS, type CurrentUser } from '@/lib/auth';
import { checkPasswordStrength, hashPassword, newTempCode, newToken, plainTempCode, sha256, verifyPassword } from '@/lib/crypto';
import { clear } from '@/lib/ratelimit';
import { checkGuestName, checkSeats, fillMessage, slugify, uniqueGuestCode } from '@/lib/guests';
import { normalizePhone, phonesIn, PHONE_HELP } from '@/lib/phone';
import { guestMatcher } from '@/lib/guest-match';
import { appUrl, getSettings } from '@/lib/settings';
import { sendSms, smsConfig } from '@/lib/sms';
import { INVITE_HOURS } from '@/lib/invites';
import { defaultSeats, MAX_RSVP_CONTACTS, withTitle } from '@/lib/wedding';
import { classifyDbError } from '@/lib/db-errors';

type FormState = { error?: string; ok?: string } | undefined;
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const refresh = () => revalidatePath('/dashboard', 'layout');
const oid = (id: string) => (ObjectId.isValid(id) ? new ObjectId(id) : null);
// a database failure shows its plain explanation, not the driver's raw message
const errMsg = (e: unknown) => { const db = classifyDbError(e); return db ? `${db.title}. ${db.message}` : e instanceof Error ? e.message : 'Something went wrong.'; };

/* =====================================================================
   Guests (super admin)
   ===================================================================== */

/**
 * The two phone fields of a form or uploaded row, read: a second number in the first box is moved to the second,
 * a second box without a first moves up, and the same number twice counts once.
 */
function readPhones(phoneIn: unknown, phone2In: unknown): { typed: string; phone: string; typed2: string; phone2: string } {
  const typed = String(phoneIn ?? '').trim(), typed2 = String(phone2In ?? '').trim();
  const all = [...phonesIn(typed), ...phonesIn(typed2)].filter((p, i, a) => a.indexOf(p) === i);
  return { typed, typed2, phone: all[0] ?? '', phone2: all[1] ?? '' };
}

/** Phone numbers are optional. With keepUnreadable, a first number that can't be read is kept in phoneRaw to be corrected later. */
async function buildGuest(user: CurrentUser, input: { name: unknown; phone: unknown; phone2?: unknown; seats?: unknown }, taken?: Set<string>, keepUnreadable = false): Promise<Result<{ guest: GuestDoc }>> {
  const n = checkGuestName(String(input.name ?? ''));
  if (!n.ok) return { ok: false, error: n.error };
  const { typed, phone, typed2, phone2 } = readPhones(input.phone, input.phone2);
  if (typed && !phone && !keepUnreadable) return { ok: false, error: `“${typed}” can’t be read as a phone number. ${PHONE_HELP}` };
  if (typed2 && !phonesIn(typed2).length && !keepUnreadable) return { ok: false, error: `Second number: “${typed2}” can’t be read as a phone number. ${PHONE_HELP}` };
  const s = checkSeats(input.seats, defaultSeats(n.name));
  if (!s.ok) return { ok: false, error: s.error };
  const now = new Date();
  const code = await uniqueGuestCode(taken);
  taken?.add(code);
  return {
    ok: true,
    guest: { _id: new ObjectId(), name: n.name, phone, phone2: phone2 || null, phoneRaw: phone ? null : typed.slice(0, 60) || null, seats: s.seats, code, slug: slugify(n.name), createdAt: now, createdBy: user._id, updatedAt: now, whatsapp: null, sms: null, opens: null },
  };
}

export async function addGuestAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    const user = await assertUser('super');
    const built = await buildGuest(user, { name: withTitle(String(form.get('title') || ''), String(form.get('name') || '')), phone: form.get('phone'), phone2: form.get('phone2'), seats: form.get('seats') });
    if (!built.ok) return { error: built.error };
    await (await col('guests')).insertOne(built.guest);
    await logActivity(user, 'Added a guest', { guest: built.guest.name });
    refresh();
    return { ok: `${built.guest.name} was added.` };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function updateGuestAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    const user = await assertUser('super');
    const id = oid(String(form.get('id') || ''));
    if (!id) return { error: 'Guest not found.' };
    const n = checkGuestName(String(form.get('name') || ''));
    if (!n.ok) return { error: n.error };
    const guests = await col('guests');
    const { typed, phone, typed2, phone2 } = readPhones(form.get('phone'), form.get('phone2'));
    if (typed2 && !phonesIn(typed2).length) return { error: `Second number: “${typed2}” can’t be read as a phone number. ${PHONE_HELP} Or leave it empty.` };
    if (typed && !phone) {
      // an unreadable number from the upload may stay as it is while something else is edited
      const before = await guests.findOne({ _id: id }, { projection: { phoneRaw: 1 } });
      if (before?.phoneRaw !== typed) return { error: `“${typed}” can’t be read as a phone number. ${PHONE_HELP} Or leave it empty.` };
    }
    const s = checkSeats(form.get('seats'), defaultSeats(n.name));
    if (!s.ok) return { error: s.error };
    // the link code never changes, so a link already sent keeps working (it moves to the new name)
    const res = await guests.updateOne({ _id: id }, { $set: { name: n.name, phone, phone2: phone2 || null, phoneRaw: phone ? null : typed || null, seats: s.seats, slug: slugify(n.name), updatedAt: new Date() } });
    if (!res.matchedCount) return { error: 'Guest not found.' };
    await logActivity(user, 'Edited a guest', { guest: n.name });
    refresh();
    return { ok: 'Saved.' };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function deleteGuestsAction(ids: string[]): Promise<Result<{ deleted: number }>> {
  try {
    const user = await assertUser('super');
    const objectIds = ids.map(oid).filter((x): x is ObjectId => !!x);
    if (!objectIds.length) return { ok: false, error: 'No guests selected.' };
    const guests = await col('guests');
    const names = (await guests.find({ _id: { $in: objectIds } }, { projection: { name: 1 } }).toArray()).map((g) => g.name);
    const res = await guests.deleteMany({ _id: { $in: objectIds } });
    await logActivity(user, `Deleted ${res.deletedCount} guest(s)`, { guests: names.slice(0, 50) });
    refresh();
    return { ok: true, deleted: res.deletedCount };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

export type ImportRow = { name: string; phone: string; phone2?: string; seats?: string | number | null };
export type ImportResult = Result<{ added: number; completed: number; secondAdded: number; skipped: { row: number; name: string; reason: string }[] }>;

/** Adds the rows from an uploaded guest list. Rows already on the list are skipped; a missing phone number is filled in. */
export async function importGuestsAction(rows: ImportRow[]): Promise<ImportResult> {
  try {
    const user = await assertUser('super');
    if (!Array.isArray(rows) || !rows.length) return { ok: false, error: 'The file has no guests.' };
    if (rows.length > 3000) return { ok: false, error: 'Please upload at most 3,000 guests at a time.' };
    const guests = await col('guests');
    const match = guestMatcher(await guests.find({}, { projection: { name: 1, phone: 1, phone2: 1 } }).toArray());
    const seen = new Set<string>();
    let completed = 0, secondAdded = 0;
    const taken = new Set<string>();
    const toAdd: GuestDoc[] = [];
    const skipped: { row: number; name: string; reason: string }[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const built = await buildGuest(user, r, taken, true);
      if (!built.ok) { skipped.push({ row: i + 1, name: String(r?.name ?? ''), reason: built.error }); continue; }
      const g = built.guest;
      const key = [g.name.toLowerCase(), g.phone, g.phone ? '' : g.phoneRaw ?? ''].join('|');
      if (seen.has(key)) { skipped.push({ row: i + 1, name: g.name, reason: 'Appears twice in this file.' }); continue; }
      seen.add(key);
      const m = match(g.name, g.phone, g.phone2 ?? '');
      if (m === 'add2') {
        const res = await guests.updateOne({ name: g.name, phone: g.phone, $or: [{ phone2: null }, { phone2: '' }, { phone2: { $exists: false } }] }, { $set: { phone2: g.phone2, updatedAt: new Date() } }, { collation: { locale: 'en', strength: 2 } });
        if (res.matchedCount) secondAdded++; else skipped.push({ row: i + 1, name: g.name, reason: 'Already on the guest list.' });
        continue;
      }
      if (m === 'skip') { skipped.push({ row: i + 1, name: g.name, reason: 'Already on the guest list.' }); continue; }
      if (m === 'fill') {
        const res = await guests.updateOne({ name: g.name, phone: '' }, { $set: { phone: g.phone, phone2: g.phone2 ?? null, phoneRaw: null, updatedAt: new Date() } }, { collation: { locale: 'en', strength: 2 } });
        if (res.matchedCount) { completed++; continue; }
      }
      toAdd.push(g);
    }
    if (toAdd.length) await guests.insertMany(toAdd, { ordered: false });
    await logActivity(user, `Uploaded a guest list: ${toAdd.length} added, ${completed ? `${completed} phone number(s) filled in, ` : ''}${secondAdded ? `${secondAdded} second number(s) added, ` : ''}${skipped.length} skipped`);
    refresh();
    return { ok: true, added: toAdd.length, completed, secondAdded, skipped };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/* =====================================================================
   Sending (all admins)
   ===================================================================== */

/** Called when an admin opens WhatsApp for a guest: the guest counts as sent. */
export async function markWhatsappSentAction(id: string): Promise<Result<{ at: string; byName: string }>> {
  return markSent(id, 'whatsapp');
}

/** Called when an admin opens their phone's Messages app with the SMS for a guest. */
export async function markPhoneSmsSentAction(id: string): Promise<Result<{ at: string; byName: string }>> {
  return markSent(id, 'phoneSms');
}

async function markSent(id: string, channel: 'whatsapp' | 'phoneSms'): Promise<Result<{ at: string; byName: string }>> {
  try {
    const user = await assertUser();
    const _id = oid(id);
    if (!_id) return { ok: false, error: 'Guest not found.' };
    const at = new Date();
    const res = await (await col('guests')).findOneAndUpdate({ _id }, { $set: { [channel]: { at, by: user._id, byName: user.username } } }, { projection: { name: 1 } });
    if (!res) return { ok: false, error: 'Guest not found.' };
    await logActivity(user, channel === 'whatsapp' ? 'Sent an invitation on WhatsApp' : 'Sent an invitation by SMS from their phone', { guest: res.name });
    refresh();
    return { ok: true, at: at.toISOString(), byName: user.username };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/** Undo "sent" (e.g. WhatsApp was opened but the message wasn't actually sent). */
const SEND_CHANNEL_LABEL = { whatsapp: 'WhatsApp', sms: 'SMS (Africa’s Talking)', phoneSms: 'SMS from phone' } as const;
export async function clearSentAction(id: string, channel: keyof typeof SEND_CHANNEL_LABEL): Promise<Result> {
  if (!Object.hasOwn(SEND_CHANNEL_LABEL, channel)) return { ok: false, error: 'Unknown channel.' };
  try {
    const user = await assertUser();
    const _id = oid(id);
    if (!_id) return { ok: false, error: 'Guest not found.' };
    const res = await (await col('guests')).findOneAndUpdate({ _id }, { $set: { [channel]: null } }, { projection: { name: 1 } });
    if (!res) return { ok: false, error: 'Guest not found.' };
    await logActivity(user, `Marked ${SEND_CHANNEL_LABEL[channel]} as not sent`, { guest: res.name });
    refresh();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

export type ResetWhat = 'sent' | 'viewed' | 'all';

/**
 * Puts guests back to "not sent" and/or "not viewed" (e.g. the message never actually went out).
 * "sent" clears WhatsApp, SMS from phone and Africa's Talking SMS; any admin may do it, like the ✕ on a chip.
 * "viewed" clears the views and PDF downloads and deletes that history; only a super admin may do it.
 */
export async function resetStatusAction(ids: string[], what: ResetWhat): Promise<Result<{ reset: number }>> {
  if (what !== 'sent' && what !== 'viewed' && what !== 'all') return { ok: false, error: 'Unknown status.' };
  try {
    const user = await assertUser(what === 'sent' ? undefined : 'super');
    const objectIds = (Array.isArray(ids) ? ids : []).map(oid).filter((x): x is ObjectId => !!x);
    if (!objectIds.length) return { ok: false, error: 'No guests selected.' };
    const set: Partial<Record<'whatsapp' | 'sms' | 'phoneSms' | 'opens' | 'pdf', null>> = {};
    if (what !== 'viewed') Object.assign(set, { whatsapp: null, sms: null, phoneSms: null });
    if (what !== 'sent') Object.assign(set, { opens: null, pdf: null });
    const guests = await col('guests');
    const names = (await guests.find({ _id: { $in: objectIds } }, { projection: { name: 1 } }).toArray()).map((g) => g.name);
    const res = await guests.updateMany({ _id: { $in: objectIds } }, { $set: set });
    if (what !== 'sent') await (await col('guest_events')).deleteMany({ guestId: { $in: objectIds } });
    const label = what === 'sent' ? 'not sent' : what === 'viewed' ? 'not viewed' : 'not sent and not viewed';
    await logActivity(user, `Marked ${res.matchedCount} guest(s) as ${label}`, { guests: names.slice(0, 50) });
    refresh();
    return { ok: true, reset: res.matchedCount };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

export type SmsSendResult = Result<{ results: { id: string; ok: boolean; error?: string }[] }>;

/** Sends the SMS invitation to up to 20 guests per call (the browser sends bigger lists in batches). */
export async function sendSmsAction(ids: string[]): Promise<SmsSendResult> {
  try {
    const user = await assertUser();
    const settings = await getSettings();
    const cfg = smsConfig();
    if (!cfg.configured) return { ok: false, error: 'SMS is not set up yet.' };
    if (!settings.smsEnabled) return { ok: false, error: 'SMS sending is switched off in Settings.' };
    const objectIds = ids.slice(0, 20).map(oid).filter((x): x is ObjectId => !!x);
    const guests = await col('guests');
    const list = await guests.find({ _id: { $in: objectIds } }).toArray();
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const g of list) {
      if (!g.phone) { results.push({ id: g._id.toHexString(), ok: false, error: `${g.name} has no phone number` }); continue; }
      const r = await sendSms(g.phone, fillMessage(settings.smsMessage, g));
      const at = new Date();
      await guests.updateOne(
        { _id: g._id },
        { $set: { sms: r.ok
          ? { at, by: user._id, byName: user.username, status: 'sent', messageId: r.messageId, cost: r.cost, error: null }
          : { at, by: user._id, byName: user.username, status: 'failed', messageId: null, cost: null, error: r.error } } },
      );
      results.push({ id: g._id.toHexString(), ok: r.ok, error: r.ok ? undefined : r.error });
    }
    const sent = results.filter((r) => r.ok).length;
    await logActivity(user, `Sent ${sent} SMS invitation(s)${results.length - sent ? `, ${results.length - sent} failed` : ''}`);
    refresh();
    return { ok: true, results };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/* =====================================================================
   Team (super admin)
   ===================================================================== */

async function makeJoinLink(user: CurrentUser): Promise<string> {
  const token = newToken();
  const now = new Date();
  await (await col('invites')).insertOne({
    _id: new ObjectId(),
    tokenHash: sha256(token),
    purpose: 'join',
    role: 'admin',
    userId: null,
    createdBy: user._id,
    createdAt: now,
    expiresAt: new Date(now.getTime() + INVITE_HOURS * 3600_000),
    usedAt: null,
    usedBy: null,
    revokedAt: null,
  });
  return `${appUrl()}/join/${token}`;
}

export async function createInviteLinkAction(): Promise<Result<{ link: string }>> {
  try {
    const user = await assertUser('super');
    const link = await makeJoinLink(user);
    await logActivity(user, 'Created an admin invite link');
    refresh();
    return { ok: true, link };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/**
 * Resets someone's password: the old one stops working, they are logged out everywhere, and a temporary code is
 * returned (shown once). Logging in with the code takes them to "create a new password".
 */
export async function resetPasswordAction(userId: string): Promise<Result<{ code: string; username: string; loginUrl: string }>> {
  try {
    const user = await assertUser('super');
    const _id = oid(userId);
    const users = await col('users');
    const target = _id ? await users.findOne({ _id, active: true }) : null;
    if (!target) return { ok: false, error: 'Admin not found.' };
    if (target._id.equals(user._id)) return { ok: false, error: 'Change your own password under My account.' };

    const invites = await col('invites');
    const code = newTempCode();
    const now = new Date();
    // earlier codes and links for this person stop working
    await invites.updateMany({ purpose: 'reset', userId: target._id, usedAt: null, revokedAt: null }, { $set: { revokedAt: now } });
    await invites.insertOne({
      _id: new ObjectId(),
      tokenHash: sha256(newToken()), // replaced by a real one when they log in with the code
      codeHash: await hashPassword(plainTempCode(code)),
      purpose: 'reset',
      role: target.role,
      userId: target._id,
      createdBy: user._id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + INVITE_HOURS * 3600_000),
      usedAt: null,
      usedBy: null,
      revokedAt: null,
    });
    await users.updateOne({ _id: target._id }, { $set: { passwordHash: '' } }); // no password matches an empty hash
    await endAllSessions(target._id);
    await clear('login-user:' + target.usernameLower); // they may be paused after guessing their old password
    await logActivity(user, 'Reset a password', { admin: target.username });
    refresh();
    return { ok: true, code, username: target.username, loginUrl: `${appUrl()}/login` };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

export async function revokeInviteAction(inviteId: string): Promise<Result> {
  try {
    const user = await assertUser('super');
    const _id = oid(inviteId);
    if (!_id) return { ok: false, error: 'Link not found.' };
    await (await col('invites')).updateOne({ _id, usedAt: null }, { $set: { revokedAt: new Date() } });
    await logActivity(user, 'Cancelled a link');
    refresh();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/** Makes an admin a super admin (at most MAX_SUPER_ADMINS), or a super admin a regular admin (never the last one). */
export async function setAdminRoleAction(userId: string, role: 'super' | 'admin'): Promise<Result> {
  try {
    const user = await assertUser('super');
    const _id = oid(userId);
    const users = await col('users');
    const target = _id ? await users.findOne({ _id, active: true }) : null;
    if (!target) return { ok: false, error: 'Admin not found.' };
    if (target.role === role) return { ok: true };

    const supers = await users.countDocuments({ role: 'super', active: true });
    if (role === 'super' && supers >= MAX_SUPER_ADMINS) {
      return { ok: false, error: `There can be at most ${MAX_SUPER_ADMINS} super admins. Make one of them a regular admin first.` };
    }
    if (role === 'admin' && supers <= 1) return { ok: false, error: 'There must always be at least one super admin.' };

    // the count is checked again in the update, so two clicks at once can't go past the limits
    const changed = await users.updateOne({ _id: target._id, role: target.role }, { $set: { role } });
    if (!changed.modifiedCount) return { ok: false, error: 'Their role was just changed by someone else. Reload the page.' };
    const after = await users.countDocuments({ role: 'super', active: true });
    if (after > MAX_SUPER_ADMINS || after < 1) {
      await users.updateOne({ _id: target._id }, { $set: { role: target.role } });
      return { ok: false, error: 'Someone else changed the super admins at the same time. Please try again.' };
    }

    await logActivity(user, role === 'super' ? 'Made a super admin' : 'Made a regular admin', { admin: target.username });
    refresh();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

export async function removeAdminAction(userId: string): Promise<Result> {
  try {
    const user = await assertUser('super');
    const _id = oid(userId);
    if (!_id) return { ok: false, error: 'Admin not found.' };
    const users = await col('users');
    const target = await users.findOne({ _id });
    if (!target) return { ok: false, error: 'Admin not found.' };
    if (target.role === 'super') return { ok: false, error: `${target.username} is a super admin. Make them a regular admin first, then remove them.` };
    await users.deleteOne({ _id });
    await endAllSessions(_id);
    await (await col('invites')).updateMany({ userId: _id, usedAt: null }, { $set: { revokedAt: new Date() } });
    await logActivity(user, 'Removed an admin', { admin: target.username });
    refresh();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/* =====================================================================
   Settings (super admin)
   ===================================================================== */

export async function saveRsvpAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    const user = await assertUser('super');
    const contacts: { name: string; phone: string }[] = [];
    for (let i = 0; i < MAX_RSVP_CONTACTS; i++) {
      const name = String(form.get(`name${i}`) || '').trim().replace(/\s+/g, ' ');
      const phoneRaw = String(form.get(`phone${i}`) || '').trim();
      if (!name && !phoneRaw) continue;
      if (!name) return { error: `Contact ${i + 1}: the name is missing.` };
      if (name.length > 40) return { error: `Contact ${i + 1}: the name is too long for the RSVP bar (40 characters at most).` };
      const e164 = normalizePhone(phoneRaw);
      if (!e164) return { error: `Contact ${i + 1}: “${phoneRaw}” can’t be read as a phone number. ${PHONE_HELP}` };
      // shown on the poster as typed (e.g. "+256 771 008212"); the number itself is checked above
      contacts.push({ name, phone: phoneRaw.replace(/\s+/g, ' ') });
    }
    if (!contacts.length) return { error: 'Add at least one RSVP contact.' };
    await (await col('settings')).updateOne({ _id: 'site' }, { $set: { rsvpContacts: contacts, updatedAt: new Date(), updatedBy: user._id } });
    await logActivity(user, 'Updated the RSVP contacts', { contacts: contacts.map((c) => c.name) });
    revalidatePath('/', 'layout');
    return { ok: 'RSVP contacts saved. Every invitation now shows them.' };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function saveMessagesAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    const user = await assertUser('super');
    const whatsappMessage = String(form.get('whatsappMessage') || '').trim();
    const smsMessage = String(form.get('smsMessage') || '').trim();
    for (const [label, msg] of [['WhatsApp', whatsappMessage], ['SMS', smsMessage]] as const) {
      if (!msg) return { error: `The ${label} message is empty.` };
      if (!msg.includes('{link}')) return { error: `The ${label} message must include {link}, where the guest’s personal link goes.` };
      if (msg.length > 1000) return { error: `The ${label} message is too long.` };
    }
    await (await col('settings')).updateOne({ _id: 'site' }, { $set: { whatsappMessage, smsMessage, updatedAt: new Date(), updatedBy: user._id } });
    await logActivity(user, 'Updated the invitation messages');
    refresh();
    return { ok: 'Messages saved.' };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function setSmsEnabledAction(enabled: boolean): Promise<Result> {
  try {
    const user = await assertUser('super');
    if (enabled && !smsConfig().configured) return { ok: false, error: 'Add the Africa’s Talking details to the server settings first.' };
    await (await col('settings')).updateOne({ _id: 'site' }, { $set: { smsEnabled: enabled, updatedAt: new Date(), updatedBy: user._id } });
    await logActivity(user, enabled ? 'Switched SMS sending on' : 'Switched SMS sending off');
    refresh();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/* =====================================================================
   My account (everyone)
   ===================================================================== */

export async function changeUsernameAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    const user = await assertUser();
    const n = checkUsername(String(form.get('username') || ''));
    if (!n.ok) return { error: n.error };
    const users = await col('users');
    const me = await users.findOne({ _id: user._id });
    if (!me || !(await verifyPassword(String(form.get('password') || ''), me.passwordHash))) return { error: 'Your current password is wrong.' };
    if (n.username === me.username) return { ok: 'That is already your username.' };
    const clash = await users.findOne({ usernameLower: n.username.toLowerCase(), _id: { $ne: me._id } });
    if (clash) return { error: 'That username is taken.' };
    await users.updateOne({ _id: me._id }, { $set: { username: n.username, usernameLower: n.username.toLowerCase() } });
    await logActivity(user, 'Changed their username', { from: me.username, to: n.username });
    refresh();
    return { ok: `Your username is now ${n.username}.` };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    const user = await assertUser();
    const users = await col('users');
    const me = await users.findOne({ _id: user._id });
    if (!me || !(await verifyPassword(String(form.get('current') || ''), me.passwordHash))) return { error: 'Your current password is wrong.' };
    const password = String(form.get('password') || '');
    if (password !== String(form.get('confirm') || '')) return { error: 'The two new passwords don’t match.' };
    const weak = checkPasswordStrength(password);
    if (weak) return { error: weak };
    await users.updateOne({ _id: me._id }, { $set: { passwordHash: await hashPassword(password) } });
    await logActivity(user, 'Changed their password');
    return { ok: 'Password changed.' };
  } catch (e) {
    return { error: errMsg(e) };
  }
}
