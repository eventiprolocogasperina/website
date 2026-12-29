import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { romeYear } from '@/lib/receipts/receipt';
import { currentYear, memberDiscountCode } from '@/lib/soci/rules';
import { formatMoney } from '@/lib/money';
import { moduleSettings } from '@/modules/registry';
import { can } from '@/server/auth/permissions';
import type { Ctx } from '@/server/auth/context-shared';
import { getDb, withTransaction } from '@/server/db/client';
import { associationMembers, discountsV2, editions, products } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { sendLoggedEmail } from '@/server/domain/email-templates/log';
import { DomainError } from '@/server/domain/errors';
import { orderCodePrefix } from '@/server/domain/orders/code';
import { membersInGoodStanding } from '@/server/domain/soci';
import { actionEmail, siteUrl } from '@/server/email/send';
import type { MemberCodesSettings } from './module';

/*
 * Codici soci di un'edizione: uno per socio in regola con la quota dell'anno dell'evento, un uso, un
 * biglietto (il più caro tra i biglietti d'ingresso), valido solo con l'email del socio (lo controlla
 * createOrder). "Aggiorna i codici" crea quelli mancanti, porta il nuovo sconto su quelli non usati e
 * spegne quelli di chi non è più in regola. I codici usati non si toccano.
 */

async function editionFor(ctx: Ctx, slug: string) {
  const [edition] = await getDb().select().from(editions).where(eq(editions.slug, slug));
  if (!edition) throw new DomainError('NOT_FOUND');
  if (!can(ctx, 'catalog.edit', { edition: slug })) throw new DomainError('FORBIDDEN');
  if (!edition.enabledModules.includes('member-codes')) throw new DomainError('NOT_FOUND');
  return edition;
}

const yearOf = (e: { startsAt: Date | null; year: number | null }) => (e.startsAt ? romeYear(e.startsAt) : (e.year ?? currentYear(new Date())));

/** Valore salvato nello sconto: percentuale intera o centesimi. */
function discountValue(s: MemberCodesSettings): number {
  return s.kind === 'percent' ? Math.min(100, Math.round(s.value)) : Math.round(s.value * 100);
}

export type MemberCodesView = {
  year: number;
  settings: MemberCodesSettings;
  valueLabel: string | null;
  eligible: number;
  ticketProducts: number;
  codes: Array<{ id: string; code: string; number: number | null; name: string; used: boolean; active: boolean }>;
  missing: number;
};

export async function memberCodesView(ctx: Ctx, slug: string): Promise<MemberCodesView> {
  const edition = await editionFor(ctx, slug);
  const settings = moduleSettings('member-codes', edition.moduleSettings) as MemberCodesSettings;
  const year = yearOf(edition);
  const db = getDb();
  const [eligible, codes, tickets] = await Promise.all([
    membersInGoodStanding(db, year),
    db
      .select({ d: discountsV2, number: associationMembers.number, first: associationMembers.firstName, last: associationMembers.lastName })
      .from(discountsV2)
      .innerJoin(associationMembers, eq(associationMembers.id, discountsV2.memberId))
      .where(eq(discountsV2.editionId, edition.id))
      .orderBy(associationMembers.number),
    db.select({ id: products.id }).from(products).where(and(eq(products.editionId, edition.id), eq(products.kind, 'ticket'), eq(products.active, true))),
  ]);
  const withCode = new Set(codes.map((c) => c.d.memberId));
  return {
    year,
    settings,
    valueLabel: settings.value > 0 ? (settings.kind === 'percent' ? `${discountValue(settings)}%` : formatMoney(discountValue(settings))) : null,
    eligible: eligible.length,
    ticketProducts: tickets.length,
    codes: codes.map((c) => ({ id: c.d.id, code: c.d.code, number: c.number, name: `${c.last} ${c.first}`, used: c.d.usedCount > 0, active: c.d.active })),
    missing: eligible.filter((m) => !withCode.has(m.id)).length,
  };
}

/** Crea o aggiorna i codici dell'edizione. */
export async function syncMemberCodes(ctx: Ctx, slug: string): Promise<{ created: number; updated: number; disabled: number }> {
  const edition = await editionFor(ctx, slug);
  if (edition.status === 'archived') throw new DomainError('EDITION_ARCHIVED');
  const settings = moduleSettings('member-codes', edition.moduleSettings) as MemberCodesSettings;
  if (!(settings.value > 0)) throw new DomainError('VALIDATION', { message: 'Prima scegli lo sconto nelle impostazioni del modulo.' });
  const value = discountValue(settings);
  const prefix = orderCodePrefix(edition.slug, edition.year);
  return withTransaction(async (tx) => {
    const tickets = (await tx.select({ id: products.id }).from(products).where(and(eq(products.editionId, edition.id), eq(products.kind, 'ticket')))).map((p) => p.id);
    if (!tickets.length) throw new DomainError('VALIDATION', { message: 'L’edizione non ha biglietti d’ingresso: il codice socio sconta un biglietto.' });
    const eligible = await membersInGoodStanding(tx, yearOf(edition));
    const existing = await tx.select().from(discountsV2).where(and(eq(discountsV2.editionId, edition.id), inArray(discountsV2.memberId, eligible.length ? eligible.map((m) => m.id) : ['00000000-0000-0000-0000-000000000000'])));
    const all = await tx.select({ id: discountsV2.id, memberId: discountsV2.memberId, usedCount: discountsV2.usedCount }).from(discountsV2).where(eq(discountsV2.editionId, edition.id));
    const values = { kind: settings.kind, value, maxUses: 1, maxUnits: 1, appliesToProductIds: tickets, active: true, updatedAt: new Date() };
    let created = 0;
    let updated = 0;
    for (const m of eligible) {
      const own = existing.find((d) => d.memberId === m.id);
      if (!own) {
        await tx.insert(discountsV2).values({ ...values, editionId: edition.id, memberId: m.id, code: memberDiscountCode(m.number!, prefix) });
        created++;
      } else if (own.usedCount === 0) {
        await tx.update(discountsV2).set(values).where(eq(discountsV2.id, own.id));
        updated++;
      }
    }
    const eligibleIds = new Set(eligible.map((m) => m.id));
    const stale = all.filter((d) => d.memberId && !eligibleIds.has(d.memberId) && d.usedCount === 0).map((d) => d.id);
    if (stale.length) await tx.update(discountsV2).set({ active: false, updatedAt: new Date() }).where(inArray(discountsV2.id, stale));
    await audit(tx, ctx, 'member_codes.synced', { entityType: 'edition', entityId: edition.id, edition: slug, after: { created, updated, disabled: stale.length, kind: settings.kind, value } });
    return { created, updated, disabled: stale.length };
  });
}

/** Email con il codice a ogni socio che ne ha uno attivo e non usato. Solo dal pulsante. */
export async function sendMemberCodes(ctx: Ctx, slug: string): Promise<{ sent: number }> {
  const edition = await editionFor(ctx, slug);
  const rows = await getDb()
    .select({ code: discountsV2.code, kind: discountsV2.kind, value: discountsV2.value, email: associationMembers.email, first: associationMembers.firstName, token: associationMembers.accessToken })
    .from(discountsV2)
    .innerJoin(associationMembers, eq(associationMembers.id, discountsV2.memberId))
    .where(and(eq(discountsV2.editionId, edition.id), eq(discountsV2.active, true), eq(discountsV2.usedCount, 0), eq(associationMembers.status, 'admitted')));
  let sent = 0;
  for (const r of rows) {
    const off = r.kind === 'percent' ? `${r.value}%` : formatMoney(r.value);
    const ok = await sendLoggedEmail(
      actionEmail({
        sender: 'iscrizioni',
        to: r.email,
        subject: `Il tuo codice socio per ${edition.title}`,
        intro: `Ciao ${r.first}, da socio hai uno sconto di ${off} su un biglietto per ${edition.title}. Il tuo codice è ${r.code}: vale una volta e solo acquistando con questa email.`,
        button: 'Acquista il biglietto',
        url: `${siteUrl()}/acquista/${edition.slug}`,
        outro: `Trovi il codice anche nella tua area soci: ${siteUrl()}/soci/${r.token}`,
      }),
      { templateKey: 'member_codes.sent', editionId: edition.id },
    );
    if (ok) sent++;
  }
  await audit(getDb(), ctx, 'member_codes.sent', { entityType: 'edition', entityId: edition.id, edition: slug, after: { sent } });
  return { sent };
}
