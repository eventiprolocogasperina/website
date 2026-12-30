import { createHmac, timingSafeEqual } from 'node:crypto';

/*
 * Verifica dei dati con cui Telegram apre la Mini App (Telegram.WebApp.initData).
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 *
 * La stringa arriva dal browser, quindi non ci si fida di niente finché la firma non torna:
 *   secret = HMAC_SHA256(key = "WebAppData", data = token del bot)
 *   hash   = hex(HMAC_SHA256(key = secret, data = campi tranne hash, ordinati, "chiave=valore" uniti da \n))
 * Più un limite di età (auth_date) perché una stringa rubata non valga per sempre.
 * Funzione pura, senza variabili d'ambiente: testata in init-data.test.ts.
 */

/** Dopo così tanto la Mini App va riaperta dal bot: initData non si rinnova da sola. */
export const INIT_DATA_MAX_AGE_SECONDS = 12 * 3600;

export type TelegramAppUser = { id: number; firstName: string };

export type InitDataCheck = { ok: true; user: TelegramAppUser; authDate: number } | { ok: false; reason: 'missing' | 'bad_hash' | 'expired' | 'no_user' };

export function verifyInitData(initData: string | null | undefined, botToken: string, nowSeconds = Math.floor(Date.now() / 1000), maxAge = INIT_DATA_MAX_AGE_SECONDS): InitDataCheck {
  if (!initData || !botToken || initData.length > 4096) return { ok: false, reason: 'missing' };
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return { ok: false, reason: 'bad_hash' };
  const dataCheck = [...params.entries()]
    .filter(([k]) => k !== 'hash')
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(dataCheck).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'bad_hash' };

  const authDate = Number(params.get('auth_date'));
  if (!Number.isInteger(authDate) || authDate <= 0 || nowSeconds - authDate > maxAge || authDate - nowSeconds > 300) return { ok: false, reason: 'expired' };

  let user: { id?: unknown; first_name?: unknown } | null = null;
  try {
    user = JSON.parse(params.get('user') ?? 'null');
  } catch {
    user = null;
  }
  if (!user || typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0) return { ok: false, reason: 'no_user' };
  return { ok: true, user: { id: user.id, firstName: typeof user.first_name === 'string' ? user.first_name.slice(0, 60) : '' }, authDate };
}

/** Per i test e per l'anteprima locale: firma dei campi come farebbe Telegram. */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const dataCheck = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secret).update(dataCheck).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}
