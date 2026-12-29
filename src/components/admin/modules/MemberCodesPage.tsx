import { AdminPage } from '@/components/admin/shell/AdminPage';
import { PageHeader } from '@/components/ui';
import { memberCodesView } from '@/modules/member-codes/server';
import { getAdminCtx } from '@/server/auth/context';
import { MemberCodesClient } from './MemberCodesClient';

/** Modulo Codici soci: un codice personale per ogni socio in regola, un uso, un biglietto. */
export async function MemberCodesPage({ edition }: { edition: string }) {
  const view = await memberCodesView((await getAdminCtx())!, edition);
  return (
    <AdminPage>
      <PageHeader
        title="Codici soci"
        subtitle={`Un codice personale per ogni socio con la quota ${view.year} pagata: vale una volta, su un solo biglietto e solo con l’email del socio. I soci lo vedono nella loro area; l’email parte solo se premi il pulsante.`}
      />
      <MemberCodesClient edition={edition} view={view} />
    </AdminPage>
  );
}
