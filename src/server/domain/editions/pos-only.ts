import 'server-only';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { romeDateTime } from '@/lib/dates';
import { SETUP_SETTINGS_KEY } from '@/lib/edition-setup';
import type { Ctx } from '@/server/auth/context-shared';
import { getDb, withTransaction } from '@/server/db/client';
import { cashRegisters, editions, products, quotaProducts, quotas, series } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';
import { remapIds } from './duplicate';
import { assertCan } from './index';

/*
 * Edizione "Solo cassa" (§9): una serata o una sagra dentro un circuito di eventi, senza pagina pubblica
 * né vendita online. Resta un'edizione a tutti gli effetti (turni, numerazione, scorte, rendiconto e
 * chiusura funzionano come sempre); cambia solo quello che serve per aprirla e che il sito non la mostra.
 */

/** Moduli che servono alla cassa e si copiano con lei (schermi dei reparti). */
const POS_MODULES = ['departments'];

/** Un prodotto si copia in un'edizione "Solo cassa" se si vende in cassa senza data e non è "Altro". */
const forPos = (p: typeof products.$inferSelect) => p.channels.includes('pos') && !p.requiresSession && !p.openPrice;

export type PosSource = { slug: string; title: string; seriesId: string | null; registers: number; products: number };

/** Edizioni da cui copiare casse e prodotti: quelle che hanno almeno una cassa, dalla più recente. */
export async function listPosSources(ctx: Ctx): Promise<PosSource[]> {
  assertCan(ctx, 'editions.create');
  const db = getDb();
  const rows = await db
    .select({ id: editions.id, slug: editions.slug, title: editions.title, seriesId: editions.seriesId, registers: count(cashRegisters.id) })
    .from(editions)
    .innerJoin(cashRegisters, eq(cashRegisters.editionId, editions.id))
    .groupBy(editions.id)
    .orderBy(sql`${editions.startsAt} desc nulls last`, desc(editions.createdAt));
  if (!rows.length) return [];
  const all = await db
    .select()
    .from(products)
    .where(inArray(products.editionId, rows.map((r) => r.id)));
  return rows.map(({ id, ...r }) => ({ ...r, products: all.filter((p) => p.editionId === id && forPos(p)).length }));
}

export type CreatePosOnlyInput = { title: string; slug: string; seriesId: string | null; copyFrom: string | null; date: string; location: string };

/**
 * Crea la bozza di un'edizione "Solo cassa" e, se indicata un'edizione di partenza, ne copia le casse
 * (stampante, numeri, "Altro"), i prodotti venduti in cassa con prezzi e reparti, le scorte senza data e
 * il modulo dei reparti. Non copia date, biglietti online, pagina, ordini, turni né codici sconto.
 */
export async function createPosOnlyEdition(ctx: Ctx, input: CreatePosOnlyInput): Promise<{ slug: string }> {
  assertCan(ctx, 'editions.create');
  return withTransaction(async (tx) => {
    const [dup] = await tx.select({ id: editions.id }).from(editions).where(eq(editions.slug, input.slug));
    if (dup) throw new DomainError('CONFLICT', { message: `Esiste già un'edizione con lo slug "${input.slug}".` });
    if (input.seriesId) {
      const [s] = await tx.select({ id: series.id }).from(series).where(eq(series.id, input.seriesId));
      if (!s) throw new DomainError('NOT_FOUND', { message: 'Il format scelto non esiste più.' });
    }
    const [source] = input.copyFrom ? await tx.select().from(editions).where(eq(editions.slug, input.copyFrom)) : [];
    if (input.copyFrom && !source) throw new DomainError('NOT_FOUND', { message: "L'edizione da cui copiare la cassa non esiste." });

    const modules = source ? source.enabledModules.filter((m) => POS_MODULES.includes(m)) : [];
    const [copy] = await tx
      .insert(editions)
      .values({
        seriesId: input.seriesId,
        slug: input.slug,
        title: input.title,
        year: Number(input.date.slice(0, 4)),
        status: 'draft',
        startsAt: romeDateTime(input.date, '00:00'),
        endsAt: romeDateTime(input.date, '23:59'),
        location: input.location || null,
        publicPageMode: 'generic',
        enabledModules: modules,
        moduleSettings: { [SETUP_SETTINGS_KEY]: { kind: 'pos', skipped: [] } },
      })
      .returning();

    const ids = new Map<string, string>();
    let copied = { products: 0, registers: 0, quotas: 0 };
    if (source) {
      const srcProducts = (await tx.select().from(products).where(eq(products.editionId, source.id)).orderBy(asc(products.sort))).filter(forPos);
      for (const p of srcProducts) {
        const [row] = await tx
          .insert(products)
          .values({
            editionId: copy.id,
            kind: p.kind,
            name: p.name,
            description: p.description,
            icon: p.icon,
            priceCents: p.priceCents,
            vatRate: p.vatRate,
            channels: ['pos'],
            issuesTicket: p.issuesTicket,
            department: p.department,
            active: p.active,
            sort: p.sort,
            minPerOrder: p.minPerOrder,
            maxPerOrder: p.maxPerOrder,
          })
          .returning({ id: products.id });
        ids.set(p.id, row.id);
      }
      const mapIds = (list: readonly string[]) => list.map((id) => ids.get(id)).filter((x): x is string => !!x);

      // Scorte: le quote senza data i cui prodotti sono stati tutti copiati ("Scorta: Zeppole").
      const srcQuotas = await tx
        .select()
        .from(quotas)
        .where(and(eq(quotas.editionId, source.id), sql`${quotas.sessionId} IS NULL`));
      const links = srcQuotas.length ? await tx.select().from(quotaProducts).where(inArray(quotaProducts.quotaId, srcQuotas.map((q) => q.id))) : [];
      for (const q of srcQuotas) {
        const own = links.filter((l) => l.quotaId === q.id).map((l) => l.productId);
        if (!own.length || own.some((id) => !ids.has(id))) continue;
        const [row] = await tx.insert(quotas).values({ editionId: copy.id, name: q.name, size: q.size }).returning({ id: quotas.id });
        await tx.insert(quotaProducts).values(mapIds(own).map((productId) => ({ quotaId: row.id, productId })));
        copied.quotas++;
      }

      const srcRegisters = await tx.select().from(cashRegisters).where(eq(cashRegisters.editionId, source.id)).orderBy(asc(cashRegisters.sort));
      for (const r of srcRegisters) {
        await tx.insert(cashRegisters).values({
          editionId: copy.id,
          name: r.name,
          productIds: r.productIds ? mapIds(r.productIds) : null,
          printerSettings: r.printerSettings,
          issuesNumbers: r.issuesNumbers,
          allowOpenAmount: r.allowOpenAmount,
          active: r.active,
          sort: r.sort,
        });
      }
      copied = { ...copied, products: srcProducts.length, registers: srcRegisters.length };

      const settings = Object.fromEntries(Object.entries(source.moduleSettings ?? {}).filter(([k]) => modules.includes(k)));
      if (Object.keys(settings).length) {
        await tx
          .update(editions)
          .set({ moduleSettings: { ...remapIds(settings, ids), [SETUP_SETTINGS_KEY]: { kind: 'pos', skipped: [] } } })
          .where(eq(editions.id, copy.id));
      }
    }

    await audit(tx, ctx, 'edition.created', {
      entityType: 'edition',
      entityId: copy.id,
      edition: copy.slug,
      after: { title: copy.title, slug: copy.slug, mode: 'pos', from: source?.slug ?? null, ...copied },
    });
    return { slug: copy.slug };
  });
}
