import 'server-only';
import { revalidateTag, unstable_cache, updateTag } from 'next/cache';

/*
 * Cache dei dati del sito pubblico (home, calendario, pagine dei format, notizie). Senza, ogni visita
 * (anche di bot e motori di ricerca) rileggeva da Neon contenuti grandi come i blocchi delle pagine:
 * il 22-11-2026 il piano gratuito ha esaurito i 5 GB di traffico mensile e il sito è rimasto fermo.
 * I dati si rileggono al massimo ogni ora e subito dopo un salvataggio dall'admin.
 * Solo dati pubblici e serializzabili in JSON (niente Date: diventerebbero stringhe).
 */
export const PUBLIC_CACHE_TAG = 'sito-pubblico';
// 1 ora: i salvataggi dall'admin aggiornano comunque subito; il tempo vale solo per i cambi automatici
// (es. edizione esaurita per gli ordini). Con le foto ancora nel database ogni rilettura pesa megabyte.
const PUBLIC_CACHE_SECONDS = 3600;

export function publicCache<A extends unknown[], R>(fn: (...args: A) => Promise<R>, key: string): (...args: A) => Promise<R> {
  return unstable_cache(fn, ['sito-pubblico', key], { tags: [PUBLIC_CACHE_TAG], revalidate: PUBLIC_CACHE_SECONDS });
}

/** Dopo una scrittura dall'admin in una Server Action: la visita successiva legge i dati nuovi. */
export function refreshPublicCacheFromAction(): void {
  updateTag(PUBLIC_CACHE_TAG);
}

/** Stessa cosa da una Route Handler (dove updateTag non è disponibile). */
export function refreshPublicCacheFromRoute(): void {
  revalidateTag(PUBLIC_CACHE_TAG, { expire: 0 });
}
