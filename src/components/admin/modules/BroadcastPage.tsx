import { asc, eq } from 'drizzle-orm';
import { AdminPage } from '@/components/admin/shell/AdminPage';
import { PageHeader } from '@/components/ui';
import { defaultThankYouPage, thankYouSummary } from '@/modules/broadcast/thank-you';
import { listWhatsappBroadcasts } from '@/modules/broadcast/whatsapp';
import { moduleSettings } from '@/modules/registry';
import { getDb } from '@/server/db/client';
import { editions, sessions } from '@/server/db/schema';
import { getSettings } from '@/server/domain/settings';
import { BroadcastClient } from './BroadcastClient';
import { ThankYouCard } from './ThankYouCard';

/** Modulo Messaggi: ringraziamento via email dopo l'evento (solo a mano) e WhatsApp a un segmento di partecipanti con anteprima dei destinatari e conferma. */
export async function BroadcastPage({ edition: slug }: { edition: string }) {
  const db = getDb();
  const [edition] = await db.select().from(editions).where(eq(editions.slug, slug));
  const [days, wa, history, thanks, thanksPage] = await Promise.all([
    db.select({ id: sessions.id, label: sessions.label }).from(sessions).where(eq(sessions.editionId, edition.id)).orderBy(asc(sessions.startsAt)),
    getSettings('whatsapp'),
    listWhatsappBroadcasts(edition.id),
    thankYouSummary(edition.id),
    defaultThankYouPage(edition),
  ]);
  const settings = moduleSettings('broadcast', edition.moduleSettings) as { whatsapp: boolean; email: boolean };
  return (
    <AdminPage>
      <PageHeader title="Messaggi" subtitle="Scrivi a chi ha un ordine pagato: il ringraziamento dopo l’evento per email e i messaggi WhatsApp. Prima vedi a quante persone arriva, poi confermi." />
      {settings.email && <ThankYouCard edition={{ slug, id: edition.id, readOnly: edition.status === 'archived' }} defaultPageUrl={thanksPage} summary={thanks} />}
      <BroadcastClient
        edition={{ slug, id: edition.id, readOnly: edition.status === 'archived', whatsapp: settings.whatsapp }}
        sessions={days}
        templates={wa.whatsapp_templates.map((t) => ({ name: t.name, body: t.body }))}
        history={history}
      />
    </AdminPage>
  );
}
