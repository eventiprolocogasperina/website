import 'server-only';
import { eq } from 'drizzle-orm';
import { readBrand } from '@/lib/edition-theme';
import { readTicketEmail } from '@/lib/ticket-email';
import { getDb } from '@/server/db/client';
import { editions, series } from '@/server/db/schema';
import { eventLook, type EventLook } from './event-look';

/** Veste dell'edizione per le email di un modello (rinvio, ringraziamento, link di pagamento…). */
export async function loadEventLook(editionId: string | null): Promise<EventLook | null> {
  if (!editionId) return null;
  const [row] = await getDb()
    .select({ title: editions.title, coverImage: editions.coverImage, moduleSettings: editions.moduleSettings, theme: series.theme })
    .from(editions)
    .leftJoin(series, eq(series.id, editions.seriesId))
    .where(eq(editions.id, editionId));
  if (!row) return null;
  return eventLook({ title: row.title, theme: row.theme?.dot ?? null, brand: readBrand(row.theme), coverImage: row.coverImage, emailCover: readTicketEmail(row.moduleSettings).cover });
}
