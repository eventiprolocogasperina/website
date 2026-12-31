import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Ctx } from '@/server/auth/context-shared';
import { getDb, withTransaction, type Tx } from '@/server/db/client';
import { screensOff } from '@/lib/cash/screens';
export { screensOff };
import { cashSales, cashSessions, editions, orderLines, ordersV2, screenHeartbeats } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';
import { publish, type DomainEvent } from '@/server/domain/events';
import { departmentSettings, editionBySlug } from './departments';
import { assertCanOn } from './shared';
import '@/server/notifications/handlers';

/*
 * Schermi dell'eliminacode (§12.2): cassa, tablet del reparto e TV «Pronti». Ognuno manda un segnale
 * «sono vivo» ogni 5 minuti (e subito quando cambia qualcosa di importante); la pagina admin
 * Cassa › Schermi mostra a che punto sono. Ordini e chiamate non passano di qui: si leggono dagli ordini.
 */

/** Ogni quanto uno schermo manda il segnale (scelta di Niccolo: 5 minuti, non 30 secondi). */
export const HEARTBEAT_MS = 5 * 60_000;
/** Giallo dopo un segnale saltato (con un minuto di margine), rosso dopo due. */
export const LATE_AFTER_MS = HEARTBEAT_MS + 60_000;
export const SILENT_AFTER_MS = 2 * HEARTBEAT_MS + 60_000;
/** Uno schermo zitto da più di 12 ore non compare più (giornata finita). */
const FORGET_AFTER_MS = 12 * 60 * 60_000;
/** Il controllo dei silenzi gira al massimo una volta al minuto per edizione e per server. */
const WATCH_EVERY_MS = 60_000;

export type ScreenKind = 'cassa' | 'reparto' | 'pronti';
export type ScreenHealth = 'ok' | 'late' | 'silent';

export function screenHealth(lastSeenAt: Date, now = new Date()): ScreenHealth {
  const age = now.getTime() - lastSeenAt.getTime();
  return age > SILENT_AFTER_MS ? 'silent' : age > LATE_AFTER_MS ? 'late' : 'ok';
}

const n = z.number().int().min(0).max(1_000_000);
/** Quello che uno schermo racconta di sé: solo numeri e stati, mai dati personali (§18.11). */
export const ScreenState = z
  .object({
    online: z.boolean().optional(),
    visible: z.boolean().optional(),
    // cassa
    register: z.string().trim().max(80).optional(),
    pending: n.optional(),
    failed: n.optional(),
    // tablet del reparto
    department: z.string().trim().max(80).optional(),
    waiting: n.optional(),
    lastCalled: n.nullable().optional(),
    // TV
    showing: n.nullable().optional(),
    audio: z.boolean().optional(),
    wakeLock: z.boolean().optional(),
  })
  .strip();
export type ScreenStateT = z.infer<typeof ScreenState>;

export const HeartbeatInput = z.object({
  id: z.uuid(),
  kind: z.enum(['cassa', 'reparto', 'pronti']),
  label: z.string().trim().min(1).max(80),
  /** Primo segnale dopo l'apertura della pagina: azzera un «Ricarica» già eseguito. */
  boot: z.boolean().default(false),
  state: ScreenState.default({}),
});

const secret = () => process.env.AUTH_SECRET || '';

/**
 * Chiave del link del TV (`/cassa/pronti/<edizione>?tv=<chiave>`). La pagina Pronti resta pubblica,
 * ma solo chi apre il link dall'admin compare tra gli schermi: un cliente che la guarda dal telefono no.
 */
export function prontiKey(slug: string): string {
  if (!secret()) throw new Error('AUTH_SECRET mancante');
  return createHmac('sha256', secret()).update(`pronti:${slug}`).digest('base64url').slice(0, 22);
}

export function validProntiKey(slug: string, key: string | null | undefined): boolean {
  if (!key || !secret()) return false;
  const a = Buffer.from(key);
  const b = Buffer.from(prontiKey(slug));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Salva il segnale di uno schermo. Risponde se l'admin ha chiesto di ricaricarlo. */
/** Toglie gli schermi di un'edizione appena conclusa (dalla transazione del cambio di stato). */
export async function forgetEditionScreens(tx: Tx, editionId: string): Promise<void> {
  await tx.delete(screenHeartbeats).where(eq(screenHeartbeats.editionId, editionId));
}

export async function recordHeartbeat(editionId: string, input: z.input<typeof HeartbeatInput>, now = new Date()): Promise<{ reload: boolean }> {
  const data = HeartbeatInput.parse(input);
  const db = getDb();
  const [row] = await db
    .insert(screenHeartbeats)
    .values({ id: data.id, editionId, kind: data.kind, label: data.label, state: data.state, lastSeenAt: now })
    .onConflictDoUpdate({
      target: screenHeartbeats.id,
      set: {
        label: data.label,
        kind: data.kind,
        state: data.state,
        lastSeenAt: now,
        ...(data.boot ? { reloadRequestedAt: null } : {}),
      },
      // Lo stesso id non passa da un'edizione all'altra: un browser riusato genera un id nuovo.
      setWhere: eq(screenHeartbeats.editionId, editionId),
    })
    .returning({ reloadRequestedAt: screenHeartbeats.reloadRequestedAt });
  if (!row) throw new DomainError('CONFLICT', { message: 'Questo schermo appartiene a un’altra edizione: ricarica la pagina.' });
  return { reload: !!row.reloadRequestedAt };
}

const lastWatch = new Map<string, number>();

/**
 * Cerca gli schermi che non rispondono più mentre una cassa dell'edizione è aperta e manda un solo
 * avviso Telegram per ogni silenzio. Non c'è un cron (Vercel gratuito ne ha uno al giorno): gira
 * quando arriva il segnale di un altro schermo o quando l'admin guarda la pagina Schermi.
 */
export async function watchSilentScreens(editionId: string, slug: string, now = new Date(), force = false): Promise<number> {
  const last = lastWatch.get(editionId) ?? 0;
  if (!force && now.getTime() - last < WATCH_EVERY_MS) return 0;
  lastWatch.set(editionId, now.getTime());
  const db = getDb();
  const [open] = await db
    .select({ id: cashSessions.id })
    .from(cashSessions)
    .where(and(eq(cashSessions.editionId, editionId), isNull(cashSessions.closedAt)))
    .limit(1);
  if (!open) return 0;
  const silent = await db
    .update(screenHeartbeats)
    .set({ silentAlertAt: now })
    .where(
      and(
        eq(screenHeartbeats.editionId, editionId),
        lt(screenHeartbeats.lastSeenAt, new Date(now.getTime() - SILENT_AFTER_MS)),
        gt(screenHeartbeats.lastSeenAt, new Date(now.getTime() - FORGET_AFTER_MS)),
        or(isNull(screenHeartbeats.silentAlertAt), lt(screenHeartbeats.silentAlertAt, screenHeartbeats.lastSeenAt)),
      ),
    )
    .returning({ kind: screenHeartbeats.kind, label: screenHeartbeats.label, lastSeenAt: screenHeartbeats.lastSeenAt });
  const events: DomainEvent[] = silent.map((s) => ({
    type: 'cash.screen_silent',
    edition: slug,
    kind: s.kind as ScreenKind,
    label: s.label,
    minutes: Math.round((now.getTime() - s.lastSeenAt.getTime()) / 60_000),
  }));
  await publish(events);
  return events.length;
}

export type ScreenRow = {
  id: string;
  kind: ScreenKind;
  label: string;
  lastSeenAt: string;
  health: ScreenHealth;
  state: ScreenStateT;
  reloadPending: boolean;
};

export type DepartmentProgress = {
  name: string;
  /** Il numero chiamato per ultimo (quello in grande sul TV). */
  lastCalled: number | null;
  waiting: number;
  oldestWaitingSince: string | null;
  /** Attesa media tra vendita e chiamata, nell'ultima ora. */
  avgWaitSeconds: number | null;
};

export type ScreensOverview = {
  now: string;
  shiftOpen: boolean;
  lastIssued: number | null;
  departments: DepartmentProgress[];
  screens: ScreenRow[];
  readyScreen: boolean;
};

/** Avanzamento della coda e stato degli schermi, per la pagina admin Cassa › Schermi. */
export async function screensOverview(ctx: Ctx, slug: string, now = new Date()): Promise<ScreensOverview> {
  assertCanOn(ctx, 'catalog.edit', slug);
  const edition = await editionBySlug(slug);
  const db = getDb();
  const since = new Date(now.getTime() - FORGET_AFTER_MS);
  const hourAgo = new Date(now.getTime() - 60 * 60_000);
  const [screens, open, issued, progress] = await Promise.all([
    db
      .select()
      .from(screenHeartbeats)
      .where(and(eq(screenHeartbeats.editionId, edition.id), gt(screenHeartbeats.lastSeenAt, since)))
      .orderBy(screenHeartbeats.kind, desc(screenHeartbeats.lastSeenAt)),
    db
      .select({ id: cashSessions.id })
      .from(cashSessions)
      .where(and(eq(cashSessions.editionId, edition.id), isNull(cashSessions.closedAt)))
      .limit(1),
    db
      .select({ number: cashSales.number })
      .from(cashSales)
      .innerJoin(ordersV2, eq(ordersV2.id, cashSales.orderId))
      .where(and(eq(cashSales.editionId, edition.id), gt(ordersV2.createdAt, since), sql`${cashSales.number} is not null`))
      .orderBy(desc(ordersV2.createdAt))
      .limit(1),
    db.execute(sql`
      with t as (
        select ${orderLines.department} as department, ${orderLines.orderId} as order_id, ${cashSales.number} as number, ${ordersV2.createdAt} as created_at,
          bool_or(${orderLines.prepStatus} in ('pending', 'preparing')) as waiting,
          max(${orderLines.readyAt}) as ready_at
        from ${orderLines}
        join ${ordersV2} on ${ordersV2.id} = ${orderLines.orderId}
        join ${cashSales} on ${cashSales.orderId} = ${ordersV2.id}
        where ${ordersV2.editionId} = ${edition.id} and ${ordersV2.status} in ('paid', 'partially_refunded')
          and ${orderLines.prepStatus} is not null and ${orderLines.department} is not null and ${ordersV2.createdAt} > ${since.toISOString()}
        group by 1, 2, 3, 4
      )
      select department,
        (array_agg(number order by ready_at desc) filter (where ready_at is not null and not waiting))[1] as "lastCalled",
        (count(*) filter (where waiting))::int as waiting,
        min(created_at) filter (where waiting) as "oldestWaitingSince",
        round(avg(extract(epoch from ready_at - created_at)) filter (where ready_at > ${hourAgo.toISOString()}))::int as "avgWaitSeconds"
      from t group by department order by department
    `),
  ]);
  const rows = (progress as unknown as { rows?: unknown[] }).rows ?? (progress as unknown as unknown[]);
  const toIso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  return {
    now: now.toISOString(),
    shiftOpen: open.length > 0,
    lastIssued: issued[0]?.number ?? null,
    readyScreen: departmentSettings(edition.moduleSettings).readyScreen,
    departments: (rows as Array<Record<string, unknown>>).map((r) => ({
      name: String(r.department),
      lastCalled: r.lastCalled == null ? null : Number(r.lastCalled),
      waiting: Number(r.waiting ?? 0),
      oldestWaitingSince: toIso(r.oldestWaitingSince),
      avgWaitSeconds: r.avgWaitSeconds == null ? null : Number(r.avgWaitSeconds),
    })),
    screens: screens.map((s) => ({
      id: s.id,
      kind: s.kind as ScreenKind,
      label: s.label,
      lastSeenAt: s.lastSeenAt.toISOString(),
      health: screenHealth(s.lastSeenAt, now),
      state: ScreenState.parse(s.state ?? {}),
      reloadPending: !!s.reloadRequestedAt,
    })),
  };
}

export const ScreenActionInput = z.object({ id: z.uuid(), action: z.enum(['reload', 'forget']) });

/** «Ricarica» (lo schermo si ricarica appena lo legge) o «Dimentica» (toglie la scheda). */
export async function screenAction(ctx: Ctx, slug: string, input: z.input<typeof ScreenActionInput>): Promise<void> {
  assertCanOn(ctx, 'catalog.edit', slug);
  const data = ScreenActionInput.parse(input);
  await withTransaction(async (tx) => {
    const [e] = await tx.select({ id: editions.id }).from(editions).where(eq(editions.slug, slug));
    if (!e) throw new DomainError('NOT_FOUND');
    const where = and(eq(screenHeartbeats.id, data.id), eq(screenHeartbeats.editionId, e.id));
    const done =
      data.action === 'reload'
        ? await tx.update(screenHeartbeats).set({ reloadRequestedAt: new Date() }).where(where).returning({ id: screenHeartbeats.id, label: screenHeartbeats.label })
        : await tx.delete(screenHeartbeats).where(where).returning({ id: screenHeartbeats.id, label: screenHeartbeats.label });
    if (!done.length) throw new DomainError('NOT_FOUND', { message: 'Schermo non trovato.' });
    await audit(tx, ctx, data.action === 'reload' ? 'cash.screen_reload' : 'cash.screen_forgotten', { entityType: 'screen', entityId: data.id, edition: slug, after: { label: done[0]!.label } });
  });
}

/** Il «Ricarica» chiesto a uno schermo, per i flussi che non lo leggono già nella loro impronta. */
export async function reloadRequested(screenId: string): Promise<boolean> {
  const [row] = await getDb().select({ at: screenHeartbeats.reloadRequestedAt }).from(screenHeartbeats).where(eq(screenHeartbeats.id, screenId));
  return !!row?.at;
}
