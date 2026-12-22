import type { Metadata } from 'next';
import Icon from '@/components/admin/Icon';
import { requireUser } from '@/lib/auth';

export const metadata: Metadata = { title: 'Invitation · Invitations' };

/** The invitation without a guest's name: look at it, open it full screen, or download it as a PDF to share. */
export default async function InvitationPage() {
  await requireUser();
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1>Invitation</h1>
          <p className="muted mt-1">The invitation as guests see it, with the name left blank. Nobody is counted as viewing it.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="btn" href="/preview" target="_blank" rel="noopener"><Icon name="external" /> Open full screen</a>
          <a className="btn btn-primary" href="/preview/pdf" download><Icon name="download" /> Download PDF</a>
        </div>
      </div>
      <section className="panel p-3 sm:p-4">
        <div className="mx-auto w-full max-w-[460px] overflow-hidden rounded-md border" style={{ aspectRatio: '1065 / 1598', borderColor: 'var(--line)' }}>
          <iframe src="/preview" title="Invitation preview" className="w-full h-full block" style={{ border: 0 }} loading="lazy" />
        </div>
        <p className="subtle text-xs text-center mt-3">The PDF is the same invitation as one page, ready to send on WhatsApp or by email, or to print.</p>
      </section>
    </div>
  );
}
