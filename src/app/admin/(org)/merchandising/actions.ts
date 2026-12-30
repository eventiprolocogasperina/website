'use server';

import type { z } from 'zod';
import { runAction } from '@/server/admin/run-action';
import {
  adjustMerchStock,
  bringMerchToEdition,
  cancelMerchOrder,
  createMerchOrder,
  importMerchFromProducts,
  linkProductToMerch,
  payMerchOrder,
  saveMerchItem,
  setMerchDelivered,
  updateMerchContact,
  variantMovements,
  type MerchItemInput,
  type MerchOrderInput,
  type StockInput,
} from '@/server/domain/merch';

const PATHS = ['/admin/merchandising', '/admin/ordini', '/admin/e'];

export async function saveMerchItemAction(id: string | null, input: MerchItemInput) {
  return runAction(PATHS, (ctx) => saveMerchItem(ctx, id, input));
}

export async function adjustMerchStockAction(variantId: string, input: z.input<typeof StockInput>) {
  return runAction(PATHS, (ctx) => adjustMerchStock(ctx, variantId, input));
}

export async function variantMovementsAction(variantId: string) {
  return runAction([], async (ctx) =>
    (await variantMovements(ctx, variantId)).map((m) => ({
      ...m,
      at: m.at.toISOString(),
    })),
  );
}

export async function createMerchOrderAction(input: MerchOrderInput) {
  return runAction(PATHS, (ctx) => createMerchOrder(ctx, input));
}

export async function setMerchDeliveredAction(orderId: string, delivered: boolean) {
  return runAction(PATHS, (ctx) => setMerchDelivered(ctx, orderId, delivered));
}

export async function updateMerchContactAction(orderId: string, input: { contactName: string; contactPhone: string | null }) {
  return runAction(PATHS, (ctx) => updateMerchContact(ctx, orderId, input));
}

export async function payMerchOrderAction(orderId: string, method: 'cash' | 'card_pos' | 'bank_transfer') {
  return runAction(PATHS, (ctx) => payMerchOrder(ctx, orderId, method));
}

export async function cancelMerchOrderAction(orderId: string, reason: string) {
  return runAction(PATHS, (ctx) => cancelMerchOrder(ctx, orderId, reason));
}

export async function bringMerchToEditionAction(itemId: string, editionSlug: string, registerIds: string[] = []) {
  return runAction(PATHS, (ctx) => bringMerchToEdition(ctx, itemId, editionSlug, registerIds));
}

export async function importMerchFromProductsAction(input: { productIds: string[]; name: string }) {
  return runAction(PATHS, (ctx) => importMerchFromProducts(ctx, input));
}

export async function linkProductToMerchAction(productId: string, variantId: string | null) {
  return runAction(PATHS, (ctx) => linkProductToMerch(ctx, { productId, variantId }));
}
