'use server';

import { updateTag } from 'next/cache';
import { runAction } from '@/server/admin/run-action';
import { BOOST_CACHE_TAG, refreshPublicSite, setBoost } from '@/server/public/boost';
import { inlinePhotoReport, moveInlinePhotos } from '@/server/domain/maintenance/inline-photos';

export async function inlinePhotoReportAction() {
  return runAction([], (ctx) => inlinePhotoReport(ctx));
}

/** Un lotto: la pagina la richiama finché `done` (il tempo di una funzione Vercel è limitato). */
export async function moveInlinePhotosAction() {
  return runAction(['/admin/sistema/manutenzione'], (ctx) => moveInlinePhotos(ctx));
}

/** Il sito pubblico rilegge tutto alla prossima visita (runAction svuota la cache del sito pubblico). */
export async function refreshPublicSiteAction() {
  return runAction(['/'], (ctx) => refreshPublicSite(ctx));
}

/** Accende il boost per `days` giorni, o lo spegne con 0. */
export async function setBoostAction(days: number) {
  const res = await runAction(['/admin/sistema/manutenzione'], (ctx) => setBoost(ctx, days));
  if (res.ok) updateTag(BOOST_CACHE_TAG);
  return res;
}
