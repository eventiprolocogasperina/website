import 'server-only';
import { eq } from 'drizzle-orm';
import { readTicketEmail, TICKET_EMAIL_KEY, TicketEmailInput, type TicketEmailSettings } from '@/lib/ticket-email';
import type { Ctx } from '@/server/auth/context-shared';
import { withTransaction } from '@/server/db/client';
import { editions } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { assertCan, editionForWrite } from './index';

// Impostazioni dell'email dei biglietti dell'edizione (Impostazioni → Email dei biglietti).

export type { TicketEmailSettings };

export async function saveTicketEmailSettings(ctx: Ctx, slug: string, input: unknown): Promise<TicketEmailSettings> {
  assertCan(ctx, 'editions.edit', slug);
  const data = TicketEmailInput.parse(input);
  await withTransaction(async (tx) => {
    const e = await editionForWrite(tx, slug);
    const before = readTicketEmail(e.moduleSettings);
    await tx.update(editions).set({ moduleSettings: { ...e.moduleSettings, [TICKET_EMAIL_KEY]: data }, updatedAt: new Date() }).where(eq(editions.id, e.id));
    await audit(tx, ctx, 'edition.ticket_email_updated', { entityType: 'edition', entityId: e.id, edition: slug, before, after: data });
  });
  return data;
}
