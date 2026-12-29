import { AdminPage } from '@/components/admin/shell/AdminPage';
import { PageHeader } from '@/components/ui';
import { feeYearFor } from '@/lib/soci/rules';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { listMembers } from '@/server/domain/soci';
import { MembersClient } from './MembersClient';

export const metadata = { title: 'Soci' };

/** Libro soci (art. 15 CTS) e domande d'iscrizione da ammettere o respingere (art. 23 CTS). */
export default async function Page() {
  const denied = await pageDenied('members.manage');
  if (denied) return denied;
  const rows = await listMembers((await getAdminCtx())!);
  return (
    <AdminPage>
      <PageHeader
        title="Soci"
        subtitle="Domande d’iscrizione, libro soci e quote. La domanda arriva con la quota pagata (carta) o da incassare (contanti); tu la ammetti o la respingi con il motivo, e se la respingi la quota va restituita."
      />
      <MembersClient rows={rows} feeYear={feeYearFor(new Date())} />
    </AdminPage>
  );
}
