import 'server-only';
import { sql } from 'drizzle-orm';
import { cache } from 'react';
import { addDaysToKey, formatDate, romeDateKey } from '@/lib/dates';
import type { Ctx } from '@/server/auth/context-shared';
import { can, canSomewhere } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { associationMembers, cashSessions, membershipFees, ordersV2, refundRequests, refundsV2, zuccalandPhotos } from '@/server/db/schema';
import { ACTIVE_STATUSES, type EditionSummary } from '@/server/domain/editions/types';
import { riunioniAgenda, type RiunioniAgenda } from '@/server/domain/riunioni';

/*
 * "Da fare" della campanella, della Panoramica e dei numerini nella barra laterale (§10.2).
 * Una sola query per i conteggi, più le riunioni per chi gestisce i soci. Ogni voce compare solo a
 * chi ha il permesso per aprire la pagina a cui porta. Nessun dato personale: solo numeri e titoli.
 */

/** Icona della voce, tradotta in componente dal client (le funzioni non passano al browser). */
export type TodoIcon = 'refund' | 'photo' | 'pending' | 'member' | 'fee' | 'convene' | 'minutes' | 'deadline' | 'register' | 'conclude';

export type TodoItem = { key: string; icon: TodoIcon; count: number; text: string; href: string; /** Scadenza passata o cassa dimenticata: in rosso. */ urgent?: boolean };

/** Numerini accanto alle voci della barra laterale. */
export type TodoBadges = { refunds: number; photos: number; members: number; meetings: number };
export type TodoBadgeKey = keyof TodoBadges;

export type TodoSummary = { items: TodoItem[]; badges: TodoBadges; /** Somma per il numero rosso della campanella. */ total: number };

export const EMPTY_TODO: TodoSummary = { items: [], badges: { refunds: 0, photos: 0, members: 0, meetings: 0 }, total: 0 };

type Counts = { refunds: number; legacyRefunds: number; photos: number; stalePending: number; applications: number; feeRefunds: number; openRegisters: string[] };

/** Casse aperte da più di così: probabilmente qualcuno ha dimenticato di fare la chiusura Z. */
const REGISTER_FORGOTTEN_HOURS = 14;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('{n}', String(n)));

const getCounts = cache(async (): Promise<Counts> => {
  const db = getDb();
  const [row] = (await db.execute(sql`
    select
      (select count(*) from ${refundsV2} where ${refundsV2.status} = 'requested')::int as "refunds",
      (select count(*) from ${refundRequests} where ${refundRequests.status} = 'pending')::int as "legacyRefunds",
      (select count(*) from ${zuccalandPhotos} where ${zuccalandPhotos.status} = 'pending')::int as "photos",
      (select count(*) from ${ordersV2}
        where ${ordersV2.status} = 'pending' and ${ordersV2.deletedAt} is null and not ${ordersV2.payOnSite}
          and ${ordersV2.createdAt} < now() - interval '1 hour'
          and (${ordersV2.expiresAt} is null or ${ordersV2.expiresAt} > now()))::int as "stalePending",
      (select count(*) from ${associationMembers} where ${associationMembers.status} = 'applied')::int as "applications",
      (select count(*) from ${membershipFees} where ${membershipFees.status} = 'refund_due')::int as "feeRefunds",
      (select coalesce(json_agg(${cashSessions.editionId}), '[]'::json) from ${cashSessions}
        where ${cashSessions.closedAt} is null and ${cashSessions.openedAt} < now() - make_interval(hours => ${REGISTER_FORGOTTEN_HOURS})) as "openRegisters"
  `)).rows as Counts[];
  return row;
});

/** Riunioni e scadenze, una volta per richiesta (le usano anche la Panoramica e la campanella). */
export const getAgenda = cache(() => riunioniAgenda());

/** Da fare per l'utente `ctx`, tra le edizioni che può vedere. Calcolato una volta per richiesta. */
export async function getTodo(ctx: Ctx, editions: EditionSummary[], now = new Date()): Promise<TodoSummary> {
  const members = can(ctx, 'members.manage');
  const [c, agenda] = await Promise.all([getCounts(), members ? getAgenda() : Promise.resolve<RiunioniAgenda | null>(null)]);
  const items: TodoItem[] = [];
  const add = (item: TodoItem) => item.count > 0 && items.push(item);
  const orders = can(ctx, 'orders.read');

  if (members) {
    add({ key: 'applications', icon: 'member', count: c.applications, text: plural(c.applications, '1 domanda d’iscrizione da valutare', '{n} domande d’iscrizione da valutare'), href: '/admin/soci' });
    add({ key: 'fee-refunds', icon: 'fee', count: c.feeRefunds, text: plural(c.feeRefunds, '1 quota socio da restituire', '{n} quote soci da restituire'), href: '/admin/soci' });
  }
  if (agenda) {
    for (const m of agenda.toConvene) {
      add({ key: `convene-${m.id}`, icon: 'convene', count: 1, text: `${m.late ? 'Avviso in ritardo' : 'Inviare l’avviso'}: ${m.title} (entro il ${formatDate(m.sendBy, 'short')})`, href: `/admin/riunioni/${m.id}`, urgent: m.late });
    }
    if (agenda.toMinute.length === 1) {
      const m = agenda.toMinute[0];
      add({ key: `minutes-${m.id}`, icon: 'minutes', count: 1, text: `Completare il verbale: ${m.title}`, href: `/admin/riunioni/${m.id}` });
    } else {
      add({ key: 'minutes', icon: 'minutes', count: agenda.toMinute.length, text: `${agenda.toMinute.length} verbali da completare o approvare`, href: '/admin/riunioni' });
    }
    const today = romeDateKey(now);
    for (const o of agenda.obligations) {
      add({ key: `deadline-${o.key}`, icon: 'deadline', count: 1, text: `${o.title} (entro il ${formatDate(o.due, 'short')})`, href: '/admin/riunioni', urgent: o.due < today });
    }
  }
  if (orders) {
    const refunds = c.refunds + c.legacyRefunds;
    add({ key: 'refunds', icon: 'refund', count: refunds, text: plural(refunds, '1 richiesta di rimborso da gestire', '{n} richieste di rimborso da gestire'), href: '/admin/rimborsi' });
    add({ key: 'pending', icon: 'pending', count: c.stalePending, text: plural(c.stalePending, '1 ordine in attesa di pagamento da più di un’ora', '{n} ordini in attesa di pagamento da più di un’ora'), href: '/admin/ordini?stato=pending' });
  }

  const photoEdition = editions.find((e) => e.modules.includes('visitor-photos') && ACTIVE_STATUSES.includes(e.status)) ?? editions.find((e) => e.modules.includes('visitor-photos'));
  const photos = photoEdition && (canSomewhere(ctx, 'photos.moderate') || can(ctx, 'photos.moderate', { edition: photoEdition.slug })) ? c.photos : 0;
  if (photoEdition) add({ key: 'photos', icon: 'photo', count: photos, text: plural(photos, '1 foto dei visitatori da moderare', '{n} foto dei visitatori da moderare'), href: `/admin/e/${photoEdition.slug}/m/visitor-photos` });

  const byId = new Map(editions.map((e) => [e.id, e]));
  const registers = new Map<string, number>();
  for (const id of c.openRegisters) registers.set(id, (registers.get(id) ?? 0) + 1);
  for (const [id, n] of registers) {
    const e = byId.get(id);
    if (!e || !can(ctx, 'catalog.edit', { edition: e.slug })) continue;
    add({ key: `register-${e.slug}`, icon: 'register', count: n, text: `${plural(n, '1 cassa aperta', '{n} casse aperte')} da più di ${REGISTER_FORGOTTEN_HOURS} ore · ${e.title}`, href: `/admin/e/${e.slug}/cassa`, urgent: true });
  }

  // Edizioni finite da almeno 3 giorni ma ancora "attive": vanno dichiarate concluse (§9).
  const ended = addDaysToKey(romeDateKey(now), -3);
  for (const e of editions) {
    const last = e.endsOn ?? e.startsOn;
    if (!last || last > ended || !ACTIVE_STATUSES.includes(e.status) || !can(ctx, 'editions.edit', { edition: e.slug })) continue;
    add({ key: `conclude-${e.slug}`, icon: 'conclude', count: 1, text: `Dichiarare conclusa: ${e.title}`, href: `/admin/e/${e.slug}` });
  }

  const badges: TodoBadges = {
    refunds: orders ? c.refunds + c.legacyRefunds : 0,
    photos,
    members: members ? c.applications + c.feeRefunds : 0,
    meetings: agenda ? agenda.toConvene.length + agenda.toMinute.length + agenda.obligations.length : 0,
  };
  return { items, badges, total: items.reduce((sum, i) => sum + i.count, 0) };
}
