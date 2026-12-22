import type { Metadata } from 'next';
import Poster from '@/components/poster/Poster';
import { requireUser } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { WEDDING as C } from '@/lib/wedding';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: `Invitation preview · ${C.couple.short} Wedding`, robots: { index: false, follow: false } };

/** The invitation with no guest on it (the name bar left blank), for admins to look at and download as a PDF. */
export default async function InvitationPreview() {
  await requireUser();
  const settings = await getSettings();
  return <Poster guest={{ name: '', seats: 1, code: '', pdfUrl: '/preview/pdf' }} rsvpContacts={settings.rsvpContacts} track={false} />;
}
