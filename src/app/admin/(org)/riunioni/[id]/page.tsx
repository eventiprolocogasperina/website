import { AdminPage } from '@/components/admin/shell/AdminPage';
import { PageHeader } from '@/components/ui';
import { convocationDeadline } from '@/lib/riunioni/statuto';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { convocationText, getMeeting, meetingContext } from '@/server/domain/riunioni';
import { getOwnAiKeyStatus } from '@/server/domain/riunioni/ai';
import { MeetingEditor, type EditorMeeting } from './MeetingEditor';

export const metadata = { title: 'Riunione' };
/** La bozza del verbale con Claude può richiedere un minuto. */
export const maxDuration = 120;

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ organo?: string }> }) {
  const denied = await pageDenied('members.manage');
  if (denied) return denied;
  const ctx = (await getAdminCtx())!;
  const { id } = await params;
  const ai = await getOwnAiKeyStatus(ctx);
  if (id === 'nuova') {
    const body = (await searchParams).organo === 'consiglio' ? 'board' : 'assembly';
    const empty: EditorMeeting = { id: null, body, status: 'proposed', title: '', startsAt: '', secondCallAt: '', location: 'Sede della Pro Loco, Via R. Milano snc, Gasperina', urgent: false, topics: '', agenda: [], attendees: '', notes: '', minutes: '', convenedAt: null, minutesApproved: false, convocationPostId: null, minutesPostId: null };
    return (
      <AdminPage className="max-w-4xl">
        <PageHeader back={{ href: '/admin/riunioni', label: 'Riunioni' }} title="Proponi una riunione" subtitle="Salva la proposta: poi il gestionale ti dice entro quando convocarla e quali punti servono." />
        <MeetingEditor meeting={empty} context={null} deadline={null} convocation={null} ai={ai} />
      </AdminPage>
    );
  }
  const m = await getMeeting(ctx, id);
  const context = await meetingContext(ctx, m);
  const editor: EditorMeeting = {
    id: m.id,
    body: m.body,
    status: m.status,
    title: m.title,
    startsAt: m.startsAt.toISOString(),
    secondCallAt: m.secondCallAt?.toISOString() ?? '',
    location: m.location ?? '',
    urgent: m.urgent,
    topics: m.topics ?? '',
    agenda: m.agenda,
    attendees: m.attendees ?? '',
    notes: m.notes ?? '',
    minutes: m.minutes ?? '',
    convenedAt: m.convenedAt?.toISOString() ?? null,
    minutesApproved: !!m.minutesApprovedAt,
    convocationPostId: m.convocationPostId,
    minutesPostId: m.minutesPostId,
  };
  return (
    <AdminPage className="max-w-4xl">
      <PageHeader back={{ href: '/admin/riunioni', label: 'Riunioni' }} title={m.title} subtitle="Proposta, ordine del giorno, convocazione e verbale." />
      <MeetingEditor meeting={editor} context={context} deadline={convocationDeadline(m.body, m.startsAt, { urgent: m.urgent })} convocation={convocationText(m)} ai={ai} />
    </AdminPage>
  );
}
