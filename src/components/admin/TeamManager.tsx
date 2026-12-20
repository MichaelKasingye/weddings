'use client';

import { useState } from 'react';
import { when } from '@/lib/format';
import { createInviteLinkAction, removeAdminAction, resetPasswordAction, revokeInviteAction, setAdminRoleAction } from '@/app/(admin)/dashboard/actions';

type U = { id: string; username: string; role: 'super' | 'admin'; lastLoginAt: string | null; createdAt: string };
type P = { id: string; purpose: 'join' | 'reset'; forUser: string | null; createdAt: string; expiresAt: string };

/** Shows a freshly made link once, with Copy and Send on WhatsApp. */
function NewLink({ link, title, message, onClose }: { link: string; title: string; message: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="alert alert-ok space-y-2">
      <p className="font-semibold">{title}</p>
      <input className="input font-mono text-xs" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link" />
      <p className="text-xs">Send it however you like. It works once and expires in 24 hours. It won’t be shown again, so copy it now.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-sm btn-primary" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { /* the field above is selectable */ } }}>
          {copied ? 'Copied ✓' : 'Copy link'}
        </button>
        <a className="btn btn-sm btn-wa" href={'https://wa.me/?text=' + encodeURIComponent(message + ' ' + link)} target="_blank" rel="noopener">Send on WhatsApp</a>
        <button className="btn btn-sm" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

/** The temporary code after a password reset, shown once. */
function NewCode({ code, username, loginUrl, onClose }: { code: string; username: string; loginUrl: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const message = `${username}, your password for the wedding invitations dashboard was reset. Log in at ${loginUrl} with the username "${username}" and this temporary code as the password: ${code} (you will then create a new password).`;
  return (
    <div className="alert alert-ok space-y-2" role="status">
      <p className="font-semibold">Password reset for {username}</p>
      <p>Temporary code: <code className="text-base font-semibold select-all">{code}</code></p>
      <p className="text-xs">Give it to {username}. They log in with it as their password and are asked to create a new one. It expires in 24 hours and won’t be shown again.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-sm btn-primary" onClick={async () => { try { await navigator.clipboard.writeText(message); setCopied(true); } catch { /* the code above is selectable */ } }}>
          {copied ? 'Copied ✓' : 'Copy message'}
        </button>
        <a className="btn btn-sm btn-wa" href={'https://wa.me/?text=' + encodeURIComponent(message)} target="_blank" rel="noopener">Send on WhatsApp</a>
        <button className="btn btn-sm" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

export default function TeamManager({ meId, maxSupers, users, pending }: { meId: string; maxSupers: number; users: U[]; pending: P[] }) {
  const [link, setLink] = useState<{ link: string; title: string; message: string } | null>(null);
  const [code, setCode] = useState<{ code: string; username: string; loginUrl: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function newInvite() {
    setBusy(true); setError('');
    const r = await createInviteLinkAction();
    setBusy(false);
    if (r.ok) setLink({ link: r.link, title: 'Invite link created', message: 'You are invited to help send the invitations for the wedding of Aaron & Josephine. Open this link to create your account:' });
    else setError(r.error);
  }
  async function reset(u: U) {
    if (!confirm(`Reset the password for ${u.username}? Their current password stops working and they are logged out. You get a temporary code to give them.`)) return;
    setError('');
    const r = await resetPasswordAction(u.id);
    if (r.ok) { setLink(null); setCode({ code: r.code, username: r.username, loginUrl: r.loginUrl }); }
    else setError(r.error);
  }
  const supers = users.filter((u) => u.role === 'super').length;
  async function setRole(u: U, role: 'super' | 'admin') {
    const question =
      role === 'super'
        ? `Make ${u.username} a super admin? They will be able to add, edit and delete guests, change settings and manage the team.`
        : u.id === meId
          ? 'Make yourself a regular admin? You will no longer be able to manage guests, settings or the team.'
          : `Make ${u.username} a regular admin? They will no longer be able to manage guests, settings or the team.`;
    if (!confirm(question)) return;
    setError('');
    const r = await setAdminRoleAction(u.id, role);
    if (!r.ok) setError(r.error);
    else if (u.id === meId) window.location.href = '/dashboard';
  }
  async function remove(u: U) {
    if (!confirm(`Remove ${u.username}? They are logged out and can no longer log in.`)) return;
    const r = await removeAdminAction(u.id);
    if (!r.ok) setError(r.error);
  }
  async function revoke(p: P) {
    if (!confirm(p.purpose === 'reset' ? `Cancel this code? ${p.forUser ?? 'They'} can’t log in until you reset their password again.` : 'Cancel this link? It will stop working.')) return;
    const r = await revokeInviteAction(p.id);
    if (!r.ok) setError(r.error);
  }

  return (
    <div className="space-y-4">
      {error && <p className="alert alert-bad">{error}</p>}
      {link && <NewLink {...link} onClose={() => setLink(null)} />}

      {code && <NewCode key={code.code} {...code} onClose={() => setCode(null)} />}

      <section className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Invite an admin</h2>
            <p className="muted text-sm">Creates a link. The person opens it, picks a username and password, and is in.</p>
          </div>
          <button className="btn btn-primary" onClick={newInvite} disabled={busy}>{busy ? 'Creating…' : 'Create invite link'}</button>
        </div>
      </section>

      <section className="panel">
        <h2 className="font-semibold px-5 pt-4 pb-2">Members ({users.length}) <span className="muted text-sm font-normal">· {supers} of {maxSupers} super admins</span></h2>
        <ul>
          {users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-3 border-t" style={{ borderColor: 'var(--line)' }}>
              <div className="flex-1 min-w-[10rem]">
                <p className="font-medium">
                  {u.username} {u.id === meId && <span className="muted text-xs">(you)</span>}{' '}
                  <span className={'chip ' + (u.role === 'super' ? 'chip-info' : 'chip-muted')}>{u.role === 'super' ? 'Super admin' : 'Admin'}</span>
                </p>
                <p className="muted text-xs">{u.lastLoginAt ? `Last login ${when(u.lastLoginAt)}` : 'Never logged in'} · joined {when(u.createdAt)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {u.role === 'admin' ? (
                  <button
                    className="btn btn-sm"
                    onClick={() => setRole(u, 'super')}
                    disabled={supers >= maxSupers}
                    title={supers >= maxSupers ? `There are already ${maxSupers} super admins` : undefined}
                  >
                    Make super admin
                  </button>
                ) : (
                  <button
                    className="btn btn-sm"
                    onClick={() => setRole(u, 'admin')}
                    disabled={supers <= 1}
                    title={supers <= 1 ? 'There must always be at least one super admin' : undefined}
                  >
                    {u.id === meId ? 'Make me a regular admin' : 'Make regular admin'}
                  </button>
                )}
                {u.id !== meId && <button className="btn btn-sm" onClick={() => reset(u)}>Reset password</button>}
                {u.role === 'admin' && <button className="btn btn-sm btn-danger" onClick={() => remove(u)}>Remove</button>}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2 className="font-semibold px-5 pt-4 pb-2">Links and codes not used yet ({pending.length})</h2>
        {pending.length === 0 ? (
          <p className="muted text-sm px-5 pb-4">None.</p>
        ) : (
          <ul>
            {pending.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3 border-t" style={{ borderColor: 'var(--line)' }}>
                <div className="flex-1 min-w-[10rem] text-sm">
                  <p className="font-medium">{p.purpose === 'join' ? 'Admin invite' : `Password reset for ${p.forUser ?? '?'}`}</p>
                  <p className="muted text-xs">Created {when(p.createdAt)} · expires {when(p.expiresAt)}</p>
                </div>
                <button className="btn btn-sm btn-danger" onClick={() => revoke(p)}>Cancel</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
