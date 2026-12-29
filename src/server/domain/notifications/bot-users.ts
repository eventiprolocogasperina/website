import 'server-only';
import { asc, eq } from 'drizzle-orm';
import type { Ctx } from '@/server/auth/context-shared';
import { loadUser } from '@/server/auth/load-user';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema';
import { getSettings } from '@/server/domain/settings';

/*
 * Chi scrive al bot. I comandi di sola lettura (/oggi, /stats, …) guardano la chat; quelli che cercano
 * ordini o cambiano dati guardano la persona: il suo ID utente Telegram è collegato a un utente
 * dell'admin (Sistema › Notifiche) e il bot agisce con i ruoli di quell'utente. Così il registro
 * attività mostra chi ha fatto cosa, e un utente disattivato perde subito anche il bot.
 */

/** Contesto dell'utente dell'admin collegato a questo ID Telegram; null se non collegato o disattivato. */
export async function telegramCtx(telegramUserId: number | string | undefined | null): Promise<Ctx | null> {
  if (telegramUserId === undefined || telegramUserId === null) return null;
  const id = String(telegramUserId);
  let link: { userId: string } | undefined;
  try {
    link = (await getSettings('telegram')).telegram_users.find((u) => u.id === id);
  } catch {
    return null;
  }
  if (!link) return null;
  const loaded = await loadUser(link.userId);
  return loaded ? { ...loaded, device: null, legacy: false, ip: null } : null;
}

/** Risposta a chi non è collegato: il suo ID serve a chi gestisce il sito per collegarlo. */
export const notLinkedMessage = (telegramUserId: number | string | undefined) =>
  `🔒 Questo comando è per le persone collegate al bot.\nIn admin: Sistema › Notifiche › Persone collegate, con questo ID: <code>${String(telegramUserId ?? '?').replace(/\D/g, '') || '?'}</code>`;

export const notAllowedMessage = '🔒 Il tuo utente dell’admin non ha il permesso per questa operazione.';

/** Utenti attivi da scegliere nell'elenco delle persone collegate. */
export async function linkableUsers(): Promise<Array<{ id: string; name: string }>> {
  return getDb().select({ id: users.id, name: users.name }).from(users).where(eq(users.active, true)).orderBy(asc(users.name));
}
