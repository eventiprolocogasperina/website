import 'server-only';
import { eq } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { parseSplash, SplashScreen, SPLASH_KEY, type SplashScreenInput } from '@/lib/public/splash';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb, withTransaction } from '@/server/db/client';
import { siteSettings } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';

/*
 * Schermata d'apertura del sito (site_settings.splash_screen). La scrive chi ha `content.edit` da
 * Admin › Sito › Schermata d'apertura. Il layout la legge da una cache di 5 minuti, svuotata a ogni
 * salvataggio; il periodo di validità lo controlla il browser.
 */

export const SPLASH_CACHE_TAG = 'splash-screen';

async function readSplash(): Promise<SplashScreen | null> {
  try {
    const [row] = await getDb().select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, SPLASH_KEY));
    return parseSplash(row?.value);
  } catch {
    return null; // Mai una pagina rotta per colpa della schermata.
  }
}

/** Per il layout pubblico. */
export const getSplash = unstable_cache(readSplash, ['splash-screen'], { tags: [SPLASH_CACHE_TAG], revalidate: 300 });

/** Per chi la modifica: senza cache. */
export const currentSplash = readSplash;

export async function saveSplash(ctx: Ctx, input: SplashScreenInput): Promise<SplashScreen> {
  if (!can(ctx, 'content.edit')) throw new DomainError('FORBIDDEN');
  const data = SplashScreen.parse(input);
  const value = JSON.stringify(data);
  await withTransaction(async (tx) => {
    const [old] = await tx.select().from(siteSettings).where(eq(siteSettings.key, SPLASH_KEY)).for('update');
    if (old) await tx.update(siteSettings).set({ value, updatedAt: new Date().toISOString() }).where(eq(siteSettings.key, SPLASH_KEY));
    else await tx.insert(siteSettings).values({ key: SPLASH_KEY, value });
    await audit(tx, ctx, 'site.splash_saved', {
      entityType: 'site_setting',
      entityId: SPLASH_KEY,
      before: old ? parseSplash(old.value) : null,
      after: data,
    });
  });
  return data;
}
