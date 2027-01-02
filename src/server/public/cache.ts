import 'server-only';
import { revalidateTag, unstable_cache, updateTag } from 'next/cache';
import { boostOn } from './boost';

/*
 * Cache dei dati del sito pubblico (home, calendario, pagine dei format, notizie). Senza, ogni visita
 * (anche di bot e motori di ricerca) rileggeva da Neon contenuti grandi come i blocchi delle pagine:
 * il 22-11-2026 il piano gratuito ha esaurito i 5 GB di traffico mensile e il sito è rimasto fermo.
 * I dati si rileggono subito dopo un salvataggio dall'admin e poi una volta al giorno (ogni ora col boost).
 * Solo dati pubblici e serializzabili in JSON (niente Date: diventerebbero stringhe).
 */
export const PUBLIC_CACHE_TAG = 'sito-pubblico';
// Con il boost acceso (vedi ./boost): 1 ora, per i cambi automatici (es. edizione esaurita per gli ordini).
const PUBLIC_CACHE_SECONDS_BOOST = 3600;
// In risparmio: un giorno. I salvataggi dall'admin e il pulsante "Aggiorna il sito pubblico" aggiornano
// comunque subito; una rilettura ogni ora a ogni visita di bot o UptimeRobot teneva sveglio Neon.
const PUBLIC_CACHE_SECONDS_SAVE = 86_400;

/**
 * Due copie in cache della stessa lettura, una per modalità: quale usare si decide a ogni richiesta
 * (boostOn legge anche lei da una cache, quindi non sveglia il database).
 */
function twoSpeedCache<A extends unknown[], R>(fn: (...args: A) => Promise<R>, keyParts: string[], tags: string[], boostSeconds: number): (...args: A) => Promise<R> {
  const save = unstable_cache(fn, keyParts, { tags, revalidate: PUBLIC_CACHE_SECONDS_SAVE });
  const boost = unstable_cache(fn, [...keyParts, 'boost'], { tags, revalidate: boostSeconds });
  return async (...args: A) => ((await boostOn()) ? boost(...args) : save(...args));
}

export function publicCache<A extends unknown[], R>(fn: (...args: A) => Promise<R>, key: string): (...args: A) => Promise<R> {
  return twoSpeedCache(fn, ['sito-pubblico', key], [PUBLIC_CACHE_TAG], PUBLIC_CACHE_SECONDS_BOOST);
}

/** Letture piccole del layout (menu, avviso, schermata d'apertura): 5 minuti col boost, un giorno senza; si svuotano
 * anche a ogni salvataggio dall'admin (tag del sito pubblico), così una nuova edizione compare subito nel menu. */
export function layoutCache<R>(fn: () => Promise<R>, key: string, tag: string): () => Promise<R> {
  return twoSpeedCache(fn, [key], [tag, PUBLIC_CACHE_TAG], 300);
}

/** Dopo una scrittura dall'admin in una Server Action: la visita successiva legge i dati nuovi. */
export function refreshPublicCacheFromAction(): void {
  updateTag(PUBLIC_CACHE_TAG);
}

/** Stessa cosa da una Route Handler (dove updateTag non è disponibile). */
export function refreshPublicCacheFromRoute(): void {
  revalidateTag(PUBLIC_CACHE_TAG, { expire: 0 });
}
