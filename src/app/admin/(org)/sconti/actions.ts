'use server';

import { runAction } from '@/server/admin/run-action';
import { deleteDiscountById, deleteUnusedDiscounts, setDiscountActive } from '@/server/domain/catalog';

/** Elimina un codice mai usato da Vendite › Sconti. */
export async function deleteDiscountFromListAction(id: string) {
  return runAction(['/admin/sconti', '/admin/e'], (ctx) => deleteDiscountById(ctx, id));
}

/** Disattiva (o riattiva) un codice da Vendite › Sconti. */
export async function setDiscountActiveAction(id: string, active: boolean) {
  return runAction(['/admin/sconti', '/admin/e'], (ctx) => setDiscountActive(ctx, id, active));
}

/** Elimina tutti i codici mai usati. */
export async function deleteUnusedDiscountsAction() {
  return runAction(['/admin/sconti', '/admin/e'], (ctx) => deleteUnusedDiscounts(ctx));
}
