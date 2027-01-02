import 'server-only';
import { eq } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb, withTransaction } from '@/server/db/client';
import { siteSettings } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';

/*
 * Modalità boost (site_settings.db_boost_until). Sul piano gratuito Neon concede 100 ore di calcolo al
 * mese e spegne il database dopo 5 minuti senza richieste: a gennaio 2027 era acceso ~18 ore al giorno
 * perché il sito lo interrogava ogni 5 minuti (cache del layout, campanella dell'admin).
 *
 * Di base (risparmio) il sito pubblico rilegge i dati solo dopo un salvataggio dall'admin, dal pulsante
 * "Aggiorna il sito pubblico" o al più una volta al giorno. Con il boost acceso, fino alla data scelta,
 * torna il comportamento di prima: dati ogni ora, menu/avviso/schermata ogni 5 minuti, campanella ogni 5.
 * La data si legge da una cache anche lei senza scadenze brevi, così sapere se il boost è acceso non
 * sveglia il database; il confronto con l'ora si fa a ogni richiesta.
 */

export const BOOST_KEY = 'db_boost_until';
export const BOOST_CACHE_TAG = 'db-boost';
/** Durate proposte in admin, in giorni. */
export const BOOST_DAYS = [1, 3, 7, 14, 30] as const;

async function readBoostUntil(): Promise<string | null> {
  const [row] = await getDb().select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, BOOST_KEY));
  const value = row?.value ?? null;
  return value && !Number.isNaN(Date.parse(value)) ? value : null;
}

const cachedBoostUntil = unstable_cache(readBoostUntil, ['db-boost-until'], { tags: [BOOST_CACHE_TAG], revalidate: 86_400 });

/** Fino a quando è acceso il boost (ISO), o null se spento o già scaduto. */
export async function boostUntil(now = new Date()): Promise<string | null> {
  try {
    const until = await cachedBoostUntil();
    return until && Date.parse(until) > now.getTime() ? until : null;
  } catch {
    return null; // database irraggiungibile: si resta in risparmio, mai una pagina rotta
  }
}

export async function boostOn(now = new Date()): Promise<boolean> {
  return (await boostUntil(now)) !== null;
}

/** Accende il boost per `days` giorni da adesso, o lo spegne con `days` = 0. */
export async function setBoost(ctx: Ctx, days: number, now = new Date()): Promise<string | null> {
  if (!can(ctx, 'settings.manage')) throw new DomainError('FORBIDDEN');
  if (days !== 0 && !(BOOST_DAYS as readonly number[]).includes(days)) throw new DomainError('VALIDATION', { message: 'Durata non valida.' });
  const until = days === 0 ? null : new Date(now.getTime() + days * 86_400_000).toISOString();
  await withTransaction(async (tx) => {
    const [old] = await tx.select().from(siteSettings).where(eq(siteSettings.key, BOOST_KEY)).for('update');
    if (until === null) {
      if (old) await tx.delete(siteSettings).where(eq(siteSettings.key, BOOST_KEY));
    } else if (old) {
      await tx.update(siteSettings).set({ value: until, updatedAt: now.toISOString() }).where(eq(siteSettings.key, BOOST_KEY));
    } else {
      await tx.insert(siteSettings).values({ key: BOOST_KEY, value: until });
    }
    await audit(tx, ctx, until ? 'system.boost_on' : 'system.boost_off', {
      entityType: 'site_setting',
      entityId: BOOST_KEY,
      before: old?.value ?? null,
      after: until,
    });
  });
  return until;
}

/** Pulsante "Aggiorna il sito pubblico": registra chi l'ha premuto; la cache la svuota runAction. */
export async function refreshPublicSite(ctx: Ctx): Promise<void> {
  if (!can(ctx, 'content.edit') && !can(ctx, 'settings.manage')) throw new DomainError('FORBIDDEN');
  await audit(getDb(), ctx, 'system.public_site_refreshed', { entityType: 'site_setting', entityId: 'sito-pubblico' });
}
