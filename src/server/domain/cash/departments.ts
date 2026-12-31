import 'server-only';
import { screensOff } from '@/lib/cash/screens';
import { and, asc, count, eq, gt, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_WAITING_PHRASES } from '@/modules/departments/module';
import { moduleSettings } from '@/modules/registry';
import type { Ctx } from '@/server/auth/context-shared';
import { getDb, withTransaction } from '@/server/db/client';
import { cashSales, editions, orderLines, ordersV2, products, screenHeartbeats } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';
import { lockOrder, requireModule } from '@/server/domain/orders/shared';
import { assertCanOn } from './shared';

/** Colonne dello schermo reparto (§12.2). */
export const PREP_STATUSES = ['pending', 'preparing', 'ready', 'delivered'] as const;
export type PrepStatus = (typeof PREP_STATUSES)[number];

/** Comande più vecchie di così non compaiono più (schermo pulito tra una giornata e l'altra). */
const WINDOW_MS = 12 * 60 * 60_000;
/** I "Pronti" restano a schermo per 20 minuti, poi si presume che siano stati ritirati. */
const READY_WINDOW_MS = 20 * 60_000;
/** Le consegnate restano sul tablet per mezz'ora (per annullare uno sbaglio), poi escono dalla lettura. */
const DELIVERED_WINDOW_MS = 30 * 60_000;

/** Impostazioni del modulo reparti che servono agli schermi. */
export type DepartmentSettings = { callSound: boolean; callVoice: boolean; readyScreen: boolean; phrases: string[] };

/** Le frasi del TV: una per riga, senza righe vuote, al massimo 30 da 140 caratteri. */
export function parsePhrases(text: string | undefined): string[] {
  return (text ?? DEFAULT_WAITING_PHRASES)
    .split('\n')
    .map((l) => l.trim().slice(0, 140))
    .filter(Boolean)
    .slice(0, 30);
}
export function departmentSettings(moduleSettingsJson: Record<string, unknown>): DepartmentSettings {
  const s = moduleSettings('departments', moduleSettingsJson) as Partial<Omit<DepartmentSettings, 'phrases'>> & { waitingPhrases?: string };
  return { callSound: s.callSound !== false, callVoice: !!s.callVoice, readyScreen: !!s.readyScreen, phrases: parsePhrases(s.waitingPhrases) };
}

export type DepartmentTicket = {
  orderId: string;
  number: number | null;
  code: string;
  at: string;
  status: PrepStatus;
  /** Quando è stata chiamata (Pronte), per «Richiama» e per l'ordine sul TV. */
  calledAt: string | null;
  lines: Array<{ name: string; quantity: number }>;
};

/** Lo stato di una comanda in un reparto è il più indietro tra le sue righe. */
export function ticketStatus(statuses: string[]): PrepStatus {
  const idx = Math.min(...statuses.map((s) => Math.max(0, PREP_STATUSES.indexOf(s as PrepStatus))));
  return PREP_STATUSES[Number.isFinite(idx) ? idx : 0];
}

/** Solo le colonne che servono: gli schermi leggono spesso e la riga intera contiene la pagina (§ traffico Neon). */
const editionCols = { id: editions.id, slug: editions.slug, title: editions.title, status: editions.status, enabledModules: editions.enabledModules, moduleSettings: editions.moduleSettings };

/** Solo lo stato dell'edizione (una riga, una colonna): il flusso SSE lo guarda ogni 30 secondi. */
export async function editionStatus(slug: string): Promise<string | null> {
  const [e] = await getDb().select({ status: editions.status }).from(editions).where(eq(editions.slug, slug));
  return e?.status ?? null;
}

export async function editionBySlug(slug: string) {
  const [e] = await getDb().select(editionCols).from(editions).where(eq(editions.slug, slug));
  if (!e) throw new DomainError('NOT_FOUND');
  return e;
}

/** I reparti dell'edizione: quelli scritti sui prodotti con il canale cassa. */
export async function listDepartments(editionId: string): Promise<string[]> {
  const rows = await getDb().selectDistinct({ d: products.department }).from(products).where(and(eq(products.editionId, editionId), isNotNull(products.department)));
  return rows
    .map((r) => r.d!.trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'it'));
}

/** Comande di un reparto per lo schermo cucina, dalla più vecchia. */
export async function departmentQueue(ctx: Ctx, slug: string, department: string, now = new Date(), known?: { id: string; enabledModules: string[] }): Promise<DepartmentTicket[]> {
  assertCanOn(ctx, 'pos.sell', slug);
  const edition = known ?? (await editionBySlug(slug));
  requireModule(edition, 'departments');
  const rows = await getDb()
    .select({ orderId: ordersV2.id, code: ordersV2.code, at: ordersV2.createdAt, number: cashSales.number, name: products.name, quantity: orderLines.quantity, status: orderLines.prepStatus, readyAt: orderLines.readyAt })
    .from(orderLines)
    .innerJoin(ordersV2, eq(ordersV2.id, orderLines.orderId))
    .innerJoin(cashSales, eq(cashSales.orderId, ordersV2.id))
    .innerJoin(products, eq(products.id, orderLines.productId))
    .where(
      and(
        eq(ordersV2.editionId, edition.id),
        inArray(ordersV2.status, ['paid', 'partially_refunded']),
        eq(orderLines.department, department),
        isNotNull(orderLines.prepStatus),
        gt(ordersV2.createdAt, new Date(now.getTime() - WINDOW_MS)),
        or(ne(orderLines.prepStatus, 'delivered'), gt(orderLines.updatedAt, new Date(now.getTime() - DELIVERED_WINDOW_MS))),
      ),
    )
    .orderBy(asc(ordersV2.createdAt));
  const map = new Map<string, DepartmentTicket & { statuses: string[] }>();
  for (const r of rows) {
    const t = map.get(r.orderId) ?? { orderId: r.orderId, number: r.number, code: r.code, at: r.at.toISOString(), status: 'pending' as PrepStatus, calledAt: null, lines: [], statuses: [] };
    t.lines.push({ name: r.name, quantity: r.quantity });
    t.statuses.push(r.status!);
    if (r.readyAt && (!t.calledAt || r.readyAt.toISOString() > t.calledAt)) t.calledAt = r.readyAt.toISOString();
    map.set(r.orderId, t);
  }
  return [...map.values()].map(({ statuses, ...t }) => ({ ...t, status: ticketStatus(statuses) }));
}

/**
 * «Impronta» delle comande di un reparto: una riga sola, per capire a ogni giro del flusso se serve
 * rileggere la lista intera. Con lo schermo indicato dice anche se l'admin ha chiesto di ricaricarlo.
 */
export async function departmentVersion(editionId: string, department: string, screenId: string | null, now = new Date()): Promise<{ version: string; reload: boolean }> {
  const [row] = await getDb()
    .select({
      n: count(),
      last: sql<string | null>`max(${orderLines.updatedAt})::text`,
      reload: screenId ? sql<boolean>`exists(select 1 from ${screenHeartbeats} where ${screenHeartbeats.id} = ${screenId} and ${screenHeartbeats.reloadRequestedAt} is not null)` : sql<boolean>`false`,
    })
    .from(orderLines)
    .innerJoin(ordersV2, eq(ordersV2.id, orderLines.orderId))
    .where(and(eq(ordersV2.editionId, editionId), eq(orderLines.department, department), isNotNull(orderLines.prepStatus), gt(ordersV2.createdAt, new Date(now.getTime() - WINDOW_MS))));
  // Il numero arriva dopo la vendita offline e le consegnate escono dalla finestra: entrano nell'impronta i minuti.
  return { version: `${row?.n ?? 0}|${row?.last ?? ''}|${Math.floor(now.getTime() / DELIVERED_WINDOW_MS)}`, reload: !!row?.reload };
}

export const PrepStatusInput = z.object({ orderId: z.uuid(), department: z.string().trim().min(1).max(80), status: z.enum(PREP_STATUSES) });

/** Sposta la comanda di un reparto nella colonna indicata. */
export async function setPrepStatus(ctx: Ctx, input: z.input<typeof PrepStatusInput>): Promise<void> {
  const data = PrepStatusInput.parse(input);
  await withTransaction(async (tx) => {
    const { order, edition } = await lockOrder(tx, data.orderId);
    assertCanOn(ctx, 'pos.sell', edition.slug);
    if (ctx.device && ctx.device.edition !== edition.slug) throw new DomainError('FORBIDDEN');
    requireModule(edition, 'departments');
    const updated = await tx
      .update(orderLines)
      // «Pronta» (anche di nuovo, cioè «Richiama») segna l'ora della chiamata; tornando indietro si toglie.
      .set({ prepStatus: data.status, updatedAt: new Date(), ...(data.status === 'ready' ? { readyAt: new Date() } : data.status === 'delivered' ? {} : { readyAt: null }) })
      .where(and(eq(orderLines.orderId, order.id), eq(orderLines.department, data.department), isNotNull(orderLines.prepStatus)))
      .returning({ id: orderLines.id });
    if (!updated.length) throw new DomainError('NOT_FOUND', { message: 'Questa comanda non è del reparto.' });
    await audit(tx, ctx, 'cash.prep_status', { entityType: 'order', entityId: order.id, edition: edition.slug, after: { department: data.department, status: data.status } });
  });
}

export type ReadyEntry = { number: number; department: string; calledAt: string };
/** `closed`: edizione conclusa, il TV si scollega (niente numeri, smette di chiedere). */
export type ReadyData = { title: string; ready: ReadyEntry[]; sound: boolean; voice: boolean; phrases: string[]; reload: string[]; closed?: boolean };

/**
 * Numeri chiamati per lo schermo pubblico (§12.2): solo numeri, reparti e ora della chiamata, nessun
 * dato personale. Esiste solo con il modulo `departments` e l'impostazione "Schermo Pronti" accesa.
 * `reload` sono gli schermi TV a cui l'admin ha chiesto di ricaricarsi (id casuali, non dicono nulla).
 */
export async function readyNumbers(slug: string, now = new Date()): Promise<ReadyData | null> {
  const [edition] = await getDb().select(editionCols).from(editions).where(eq(editions.slug, slug));
  if (!edition || !edition.enabledModules.includes('departments')) return null;
  const settings = departmentSettings(edition.moduleSettings);
  if (!settings.readyScreen) return null;
  if (screensOff(edition.status)) return { title: edition.title, ready: [], sound: false, voice: false, phrases: [], reload: [], closed: true };
  const [rows, reload] = await Promise.all([
    getDb()
      .select({ number: cashSales.number, department: orderLines.department, readyAt: orderLines.readyAt })
      .from(orderLines)
      .innerJoin(ordersV2, eq(ordersV2.id, orderLines.orderId))
      .innerJoin(cashSales, eq(cashSales.orderId, ordersV2.id))
      .where(and(eq(ordersV2.editionId, edition.id), inArray(ordersV2.status, ['paid', 'partially_refunded']), eq(orderLines.prepStatus, 'ready'), isNotNull(cashSales.number), gt(orderLines.readyAt, new Date(now.getTime() - READY_WINDOW_MS))))
      .orderBy(asc(orderLines.readyAt)),
    getDb()
      .select({ id: screenHeartbeats.id })
      .from(screenHeartbeats)
      .where(and(eq(screenHeartbeats.editionId, edition.id), eq(screenHeartbeats.kind, 'pronti'), isNotNull(screenHeartbeats.reloadRequestedAt))),
  ]);
  const byKey = new Map<string, ReadyEntry>();
  for (const r of rows) {
    // Più righe dello stesso ordine: vale la chiamata più recente.
    byKey.set(`${r.number}|${r.department}`, { number: r.number!, department: r.department ?? '', calledAt: r.readyAt!.toISOString() });
  }
  const ready = [...byKey.values()].sort((a, b) => a.calledAt.localeCompare(b.calledAt));
  return { title: edition.title, ready, sound: settings.callSound, voice: settings.callVoice, phrases: settings.phrases, reload: reload.map((r) => r.id) };
}
