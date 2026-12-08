'use server';

import { runAction } from '@/server/admin/run-action';
import { inlinePhotoReport, moveInlinePhotos } from '@/server/domain/maintenance/inline-photos';

export async function inlinePhotoReportAction() {
  return runAction([], (ctx) => inlinePhotoReport(ctx));
}

/** Un lotto: la pagina la richiama finché `done` (il tempo di una funzione Vercel è limitato). */
export async function moveInlinePhotosAction() {
  return runAction(['/admin/sistema/manutenzione'], (ctx) => moveInlinePhotos(ctx));
}
