import 'server-only';
import { eq } from 'drizzle-orm';
import { cache } from 'react';
import { getDb } from '@/server/db/client';
import { siteSettings } from '@/server/db/schema';
import { publicCache } from './cache';

/**
 * Il checkout nuovo sostituisce i componenti d'acquisto di prima (Zuccaland, A&P), le schede /eventi
 * delle edizioni usano la scheda nuova col catalogo e i vecchi URL di successo portano alla conferma
 * nuova. Acceso di default dal 2026-11-11 (checkout classico chiuso); NUOVO_CHECKOUT=0 lo spegne solo
 * per emergenza.
 */
export const newCheckoutEnabled = () => process.env.NUOVO_CHECKOUT !== '0';

export const PUBLIC_V2 = 'public_v2';

/**
 * Flag `site_settings.public_v2` (prompt 17): acceso, menu con la tendina Eventi, calendario dalle edizioni
 * e schede /eventi/[slug] nuove. Spento (default, migrazione 0013) o database irraggiungibile: il sito di oggi.
 */
const readPublicV2 = publicCache(async (): Promise<boolean> => {
  const [row] = await getDb().select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, PUBLIC_V2));
  return row?.value === 'true';
}, 'public-v2');

export const publicV2Enabled = cache(async (): Promise<boolean> => {
  try {
    return await readPublicV2(); // un errore non entra in cache: alla visita dopo si riprova
  } catch {
    return false;
  }
});
