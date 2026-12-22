import { getCurrentUser } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { invitationPdf } from '@/lib/invite-pdf';
import { WEDDING as C } from '@/lib/wedding';

/** GET /preview/pdf: the blank invitation (no guest's name) as a PDF, for admins to share. Not counted anywhere. */
export async function GET() {
  if (!(await getCurrentUser())) return new Response('Please log in to the dashboard first.', { status: 401 });
  const settings = await getSettings();
  const pdf = await invitationPdf(null, settings.rsvpContacts);
  const name = `Wedding invitation - ${C.couple.short}`;
  const ascii = name.normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/["\\/:*?<>|]/g, '').trim();
  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${ascii || 'Wedding invitation'}.pdf"; filename*=UTF-8''${encodeURIComponent(name + '.pdf')}`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
