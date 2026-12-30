import 'server-only';
import { NextResponse } from 'next/server';
import { verifyInitData } from '@/lib/telegram-app/init-data';
import type { Ctx } from '@/server/auth/context-shared';
import { loadUser } from '@/server/auth/load-user';
import { isRateLimited, recordFailure } from '@/server/auth/rateLimit';
import { isDomainError } from '@/server/domain/errors';
import { telegramCtx } from '@/server/domain/notifications/bot-users';
import { log } from '@/server/log';
import { refreshPublicCacheFromRoute } from '@/server/public/cache';

/*
 * Chi usa la Mini App Telegram (/tg). Nessun cookie: ogni chiamata a /api/tg/* porta initData
 * nell'header X-Telegram-Init-Data, il server ne verifica la firma con il token del bot (§18.3) e
 * risale all'utente dell'admin collegato in Sistema › Notifiche › Persone collegate. Da lì valgono i
 * ruoli di quell'utente, come nell'admin; un utente disattivato o scollegato perde subito l'accesso.
 */

export const INIT_DATA_HEADER = 'x-telegram-init-data';

export type TgAuth = { ctx: Ctx; telegramUserId: number } | { ctx: null; status: 401 | 403; error: string; telegramUserId?: number };

function requestIp(request: Request): string | null {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || request.headers.get('x-real-ip') || null;
  return ip && /^[0-9a-f.:]+$/i.test(ip) ? ip : null;
}

/**
 * Solo in sviluppo locale (mai su Vercel): TG_APP_DEV_USER_ID apre la Mini App nel browser come quell'utente
 * dell'admin, senza Telegram. Serve per le prove con i dati finti.
 */
async function devCtx(): Promise<Ctx | null> {
  const id = process.env.TG_APP_DEV_USER_ID;
  if (!id || process.env.VERCEL || process.env.NODE_ENV === 'production') return null;
  const loaded = await loadUser(id);
  return loaded ? { ...loaded, device: null, legacy: false, ip: null } : null;
}

export async function tgAuth(request: Request): Promise<TgAuth> {
  const ip = requestIp(request);
  const dev = await devCtx();
  if (dev) return { ctx: { ...dev, ip }, telegramUserId: 0 };

  const limitKey = `tg-app:${ip ?? 'unknown'}`;
  if (isRateLimited(limitKey, 20)) return { ctx: null, status: 401, error: 'Troppi tentativi. Riapri l’app dal bot tra qualche minuto.' };
  const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
  const check = verifyInitData(request.headers.get(INIT_DATA_HEADER), token);
  if (!check.ok) {
    recordFailure(limitKey);
    const error = check.reason === 'expired' ? 'La sessione è scaduta: chiudi e riapri l’app dal bot.' : 'Apri l’app dal bot Telegram della Pro Loco.';
    return { ctx: null, status: 401, error };
  }
  const ctx = await telegramCtx(check.user.id);
  if (!ctx) return { ctx: null, status: 403, error: 'Non sei ancora collegato.', telegramUserId: check.user.id };
  return { ctx: { ...ctx, ip }, telegramUserId: check.user.id };
}

/**
 * Corpo comune delle rotte /api/tg/*: autenticazione, errori di dominio in italiano, cache del sito
 * svuotata dopo ogni scrittura riuscita.
 */
export async function tgRoute(request: Request, fn: (ctx: Ctx) => Promise<unknown>, opts: { write?: boolean } = {}): Promise<NextResponse> {
  const auth = await tgAuth(request);
  if (!auth.ctx) return NextResponse.json({ error: auth.error, telegramUserId: auth.telegramUserId ?? null, notLinked: auth.status === 403 }, { status: auth.status, headers: NO_STORE });
  try {
    const data = await fn(auth.ctx);
    if (opts.write) refreshPublicCacheFromRoute();
    return NextResponse.json(data ?? { ok: true }, { headers: NO_STORE });
  } catch (error) {
    if (isDomainError(error)) return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    if (error && typeof error === 'object' && 'issues' in error) {
      const first = (error as { issues: Array<{ message: string }> }).issues[0];
      return NextResponse.json({ error: first?.message ?? 'Alcuni dati non sono validi.' }, { status: 400, headers: NO_STORE });
    }
    log.error('Mini App Telegram: operazione non riuscita', { error });
    return NextResponse.json({ error: 'Qualcosa non è andato. Riprova tra poco.' }, { status: 500, headers: NO_STORE });
  }
}

const NO_STORE = { 'Cache-Control': 'no-store' };
