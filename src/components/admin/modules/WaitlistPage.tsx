import { eq } from 'drizzle-orm';
import { AdminPage } from '@/components/admin/shell/AdminPage';
import { PageHeader } from '@/components/ui';
import { listWaitlist } from '@/modules/waitlist/server';
import { getAdminCtx } from '@/server/auth/context';
import { can } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { editions } from '@/server/db/schema';
import { WaitlistClient } from './WaitlistClient';

/** Modulo Lista d'attesa: chi si è iscritto quando era esaurito, in ordine d'iscrizione. Nessuna email automatica. */
export async function WaitlistPage({ edition: slug }: { edition: string }) {
  const ctx = (await getAdminCtx())!;
  const [edition] = await getDb().select({ status: editions.status }).from(editions).where(eq(editions.slug, slug));
  const rows = await listWaitlist(ctx, slug);
  return (
    <AdminPage>
      <PageHeader
        title="Lista d’attesa"
        subtitle="Chi si è iscritto dalla pagina d’acquisto quando era esaurito. Il sito non manda email: quando si libera un posto contatti tu le persone, in ordine, e segni a che punto sei."
      />
      <WaitlistClient edition={slug} rows={rows} canEdit={can(ctx, 'orders.edit', { edition: slug }) && edition.status !== 'archived'} archived={edition.status === 'archived'} />
    </AdminPage>
  );
}
