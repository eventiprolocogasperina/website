import { AdminPage } from '@/components/admin/shell/AdminPage';
import { PageHeader } from '@/components/ui';
import { feeYearFor } from '@/lib/soci/rules';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { listMembers } from '@/server/domain/soci';
import { listBoard, listVolunteers } from '@/server/domain/soci/board';
import { BoardClient, VolunteersView } from './BoardClient';
import { MembersClient } from './MembersClient';
import { SociTabs } from './SociTabs';

export const metadata = { title: 'Soci' };

/** Libro soci (art. 15 CTS) e domande d'iscrizione da ammettere o respingere (art. 23 CTS). */
export default async function Page({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const denied = await pageDenied('members.manage');
  if (denied) return denied;
  const ctx = (await getAdminCtx())!;
  const vista = (await searchParams).vista;
  const view = vista === 'bacheca' || vista === 'volontari' ? vista : 'soci';
  return (
    <AdminPage>
      <PageHeader
        title="Soci"
        subtitle="Domande d’iscrizione, libro soci e quote. La domanda arriva con la quota pagata (carta) o da incassare (contanti); tu la ammetti o la respingi con il motivo, e se la respingi la quota va restituita."
      />
      <SociTabs current={view} />
      {view === 'soci' && <MembersClient rows={await listMembers(ctx)} feeYear={feeYearFor(new Date())} />}
      {view === 'bacheca' && <BoardClient rows={await listBoard(ctx)} />}
      {view === 'volontari' && <VolunteersView rows={await listVolunteers(ctx)} />}
    </AdminPage>
  );
}
