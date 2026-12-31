'use server';

import { revalidateTag } from 'next/cache';
import { runAction } from '@/server/admin/run-action';
import { saveSplash, SPLASH_CACHE_TAG } from '@/server/domain/site/splash';
import type { SplashScreenInput } from '@/lib/public/splash';

// Il layout pubblico legge la schermata dalla cache (tag splash-screen): dopo il salvataggio si aggiorna subito.
export async function saveSplashAction(input: SplashScreenInput) {
  const res = await runAction(['/admin/sito/schermata', '/'], (ctx) => saveSplash(ctx, input));
  if (res.ok) revalidateTag(SPLASH_CACHE_TAG, 'max');
  return res.ok ? { ok: true as const } : res;
}
