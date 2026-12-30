// Merchandising dalla cassa su un Postgres vero: articoli portati sulle casse scelte, prenotazioni pagate
// subito (vendita dell'evento) o al ritiro (ordine del merchandising), elenco "Da ritirare", incasso sul turno
// (Z della cassa) e consegna che scala il magazzino; importazione dei prodotti creati a mano negli eventi.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MERCH_EDITION_SLUG } from '@/lib/merch';
import { deviceCtx, type Ctx } from '@/server/auth/context-shared';
import type { Permission } from '@/server/auth/permissions';
import { cashRegisters, cashSales, devices, editions, merchOrders, ordersV2, products } from '@/server/db/schema';
import { getPosCatalog } from '@/server/domain/cash/catalog';
import { saveRegister } from '@/server/domain/cash/registers';
import { openSession, sessionSummary } from '@/server/domain/cash/sessions';
import { DomainError } from '@/server/domain/errors';
import { createOrder } from '@/server/domain/orders';
import { createEdition, key, owner, type Fixture } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';
import { adjustMerchStock, bringMerchToEdition, getMerchOverview, importMerchFromProducts, listLinkableProducts, saveMerchItem, splitProductName } from './index';
import { collectMerchAtPos, deliverMerchAtPos, listPosPickups, reserveMerchAtPos } from './pos';

const enabled = !!process.env.TEST_DATABASE_URL;

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'nessun errore';
}

describe('nomi dei prodotti da importare', () => {
  it('separa il nome dalla taglia', () => {
    expect(splitProductName('Maglia Chi bellezza - XL')).toEqual({ base: 'Maglia Chi bellezza', variant: 'XL' });
    expect(splitProductName('T-shirt (M)')).toEqual({ base: 'T-shirt', variant: 'M' });
    expect(splitProductName('T-shirt Pro Loco · XXL')).toEqual({ base: 'T-shirt Pro Loco', variant: 'XXL' });
    expect(splitProductName('Maglietta S')).toEqual({ base: 'Maglietta', variant: 'S' });
    expect(splitProductName('Borraccia')).toEqual({ base: 'Borraccia', variant: '' });
  });
});

describe.skipIf(!enabled)('merchandising in cassa', () => {
  let f: Fixture;
  let itemId: string;
  let m: string;
  let main: string;
  let bar: string;
  let shift: string;
  let till: Ctx;
  let pM: string;
  let pL: string;
  const variant = async (label: string) => (await getMerchOverview(owner)).items.find((i) => i.id === itemId)!.variants.find((v) => v.label === label)!;

  async function device(edition: string, permissions: Permission[], registerId: string | null): Promise<Ctx> {
    const name = `pos-${randomUUID().slice(0, 6)}`;
    const [d] = await getDb().insert(devices).values({ name, tokenHash: randomUUID(), editionSlug: edition, kind: 'pos', permissions }).returning();
    return deviceCtx({ id: d.id, name, edition, kind: 'pos', registerId, permissions }, null);
  }

  beforeAll(async () => {
    f = await createEdition();
    ({ id: itemId } = await saveMerchItem(owner, null, {
      name: 'Felpa Zuccaland',
      priceCents: 3000,
      active: true,
      variants: [
        { label: 'M', active: true },
        { label: 'L', active: true },
      ],
    }));
    m = (await variant('M')).id;
    await adjustMerchStock(owner, m, { mode: 'load', quantity: 5 });
    ({ id: main } = await saveRegister(owner, f.slug, null, { name: 'Cassa principale', issuesNumbers: true, active: true, productIds: null }));
    ({ id: bar } = await saveRegister(owner, f.slug, null, { name: 'Bar', issuesNumbers: false, active: true, productIds: [f.ticket.id] }));
    till = await device(f.slug, ['pos.sell', 'pos.open_close_session'], main);
    ({ sessionId: shift } = await openSession(till, { registerId: main, openingFloatCents: 0 }));
  });
  afterAll(async () => {
    await closeTestDb();
  });

  it('porta a un evento sulle casse scelte: la cassa limitata riceve le taglie, il listino mostra il magazzino', async () => {
    expect(await bringMerchToEdition(owner, itemId, f.slug, [bar])).toMatchObject({ added: 2, registers: 1 });
    const [reg] = await getDb().select().from(cashRegisters).where(eq(cashRegisters.id, bar));
    const ps = (await getDb().select().from(products).where(eq(products.editionId, f.edition.id))).filter((p) => p.merchVariantId);
    pM = ps.find((p) => p.merchVariantId === m)!.id;
    pL = ps.find((p) => p.merchVariantId !== m)!.id;
    expect(reg.productIds).toEqual(expect.arrayContaining([f.ticket.id, pM, pL]));
    const cat = await getPosCatalog(main);
    expect(cat.products.find((p) => p.id === pM)?.merchAvailable).toBe(5);
    expect(cat.products.find((p) => p.id === f.ticket.id)?.merchAvailable ?? null).toBeNull();
  });

  it('prenotata e pagata in cassa: vendita dell’evento nel turno, pezzi prenotati finché non si consegnano', async () => {
    const before = await sessionSummary(owner, shift);
    const r = await reserveMerchAtPos(till, {
      cashSessionId: shift,
      contactName: 'Anna Rossi',
      lines: [{ productId: pM, quantity: 2 }],
      pay: { method: 'cash', cashReceivedCents: 10000 },
      idempotencyKey: key(),
      expectedTotalCents: 6000,
    });
    expect(r).toMatchObject({ paid: true, totalCents: 6000 });
    expect(r.sale?.changeCents).toBe(4000);
    const [o] = await getDb().select().from(ordersV2).where(eq(ordersV2.id, r.orderId));
    expect(o).toMatchObject({ editionId: f.edition.id, status: 'paid', channel: 'pos' });
    const [row] = await getDb().select().from(merchOrders).where(eq(merchOrders.orderId, r.orderId));
    expect(row).toMatchObject({ contactName: 'Anna Rossi', deliveredAt: null });
    // Pagata: conta come venduta (incasso), ma i pezzi escono dal magazzino solo alla consegna.
    expect(await variant('M')).toMatchObject({ inStock: 5, reserved: 2, available: 3, sold: 2 });
    const after = await sessionSummary(owner, shift);
    expect(after.expectedCashCents - before.expectedCashCents).toBe(6000);
    // In elenco "Da ritirare", già pagata; alla consegna esce dal magazzino.
    const pick = (await listPosPickups(till, f.slug, 'anna')).find((p) => p.orderId === r.orderId)!;
    expect(pick).toMatchObject({ dueCents: 0, delivered: false, where: f.edition.title, summary: '2 × Felpa Zuccaland · M' });
    await deliverMerchAtPos(till, f.slug, r.orderId);
    expect(await variant('M')).toMatchObject({ inStock: 3, reserved: 0, sold: 2, revenueCents: 6000 });
    expect((await listPosPickups(till, f.slug, '')).some((p) => p.orderId === r.orderId)).toBe(false);
  });

  it('solo articoli del merch; turno di un’altra edizione o dispositivo di un altro evento: rifiutati', async () => {
    expect(await codeOf(reserveMerchAtPos(till, { cashSessionId: shift, contactName: 'Anna Rossi', lines: [{ productId: f.ticket.id, quantity: 1 }], pay: null, idempotencyKey: key() }))).toBe(
      'VALIDATION',
    );
    const g = await createEdition();
    const stranger = await device(g.slug, ['pos.sell'], null);
    expect(await codeOf(reserveMerchAtPos(stranger, { cashSessionId: shift, contactName: 'Anna Rossi', lines: [{ productId: pM, quantity: 1 }], pay: null, idempotencyKey: key() }))).toBe('FORBIDDEN');
    expect(await codeOf(listPosPickups(stranger, f.slug, ''))).toBe('FORBIDDEN');
  });

  it('prenotata al ritiro: ordine del merchandising anche senza permessi lì; incasso sul turno e consegna', async () => {
    const r = await reserveMerchAtPos(till, {
      cashSessionId: shift,
      contactName: 'Marco Bianchi',
      contactPhone: '333 1234567',
      lines: [{ productId: pL, quantity: 1 }],
      pay: null,
      idempotencyKey: key(),
    });
    expect(r).toMatchObject({ paid: false, totalCents: 3000 });
    const [o] = await getDb().select({ status: ordersV2.status, slug: editions.slug }).from(ordersV2).innerJoin(editions, eq(editions.id, ordersV2.editionId)).where(eq(ordersV2.id, r.orderId));
    expect(o).toMatchObject({ status: 'pending', slug: MERCH_EDITION_SLUG });
    const pick = (await listPosPickups(till, f.slug, r.code)).find((p) => p.orderId === r.orderId)!;
    expect(pick).toMatchObject({ dueCents: 3000, where: 'Prenotazione merch', name: 'Marco Bianchi' });
    expect(JSON.stringify(pick)).not.toContain('1234567');

    const before = await sessionSummary(owner, shift);
    const k = key();
    expect(await codeOf(collectMerchAtPos(till, f.slug, { orderId: r.orderId, cashSessionId: shift, method: 'cash', idempotencyKey: k, expectedDueCents: 100 }))).toBe('PRICE_CHANGED');
    const c = await collectMerchAtPos(till, f.slug, { orderId: r.orderId, cashSessionId: shift, method: 'cash', cashReceivedCents: 5000, idempotencyKey: k, expectedDueCents: 3000 });
    expect(c).toMatchObject({ amountCents: 3000, changeCents: 2000, duplicate: false, register: 'Cassa principale' });
    expect((await collectMerchAtPos(till, f.slug, { orderId: r.orderId, cashSessionId: shift, method: 'cash', cashReceivedCents: 5000, idempotencyKey: k, expectedDueCents: 3000 })).duplicate).toBe(
      true,
    );
    const [sale] = await getDb().select().from(cashSales).where(eq(cashSales.orderId, r.orderId));
    expect(sale).toMatchObject({ editionId: f.edition.id, cashSessionId: shift });
    const [paid] = await getDb().select({ status: ordersV2.status, editionId: ordersV2.editionId }).from(ordersV2).where(eq(ordersV2.id, r.orderId));
    expect(paid.status).toBe('paid');
    expect(paid.editionId).not.toBe(f.edition.id);
    const after = await sessionSummary(owner, shift);
    expect(after.expectedCashCents - before.expectedCashCents).toBe(3000);

    expect(await variant('L')).toMatchObject({ inStock: 0, reserved: 1, sold: 1 });
    await deliverMerchAtPos(till, f.slug, r.orderId);
    expect(await variant('L')).toMatchObject({ inStock: -1, reserved: 0, sold: 1, revenueCents: 3000 });
  });

  it('importa nel merch i prodotti creati a mano: un articolo con le taglie, le vendite già fatte contano', async () => {
    const mk = (name: string) =>
      getDb()
        .insert(products)
        .values({ editionId: f.edition.id, kind: 'merch', name, priceCents: 1800, channels: ['pos'] })
        .returning();
    const [[s], [xl]] = await Promise.all([mk('Maglia Chi bellezza - S'), mk('Maglia Chi bellezza - XL')]);
    await createOrder(owner, { editionId: f.edition.id, channel: 'admin', lines: [{ productId: xl.id, quantity: 2 }], idempotencyKey: key(), payNow: 'cash' });
    const linkable = (await listLinkableProducts(owner)).filter((p) => p.baseName === 'Maglia Chi bellezza');
    expect(linkable.map((p) => p.variantLabel).sort()).toEqual(['S', 'XL']);
    const r = await importMerchFromProducts(owner, { productIds: [s.id, xl.id], name: 'Maglia Chi bellezza ’e paisà' });
    expect(r.linked).toBe(2);
    const item = (await getMerchOverview(owner)).items.find((i) => i.id === r.itemId)!;
    expect(item).toMatchObject({ name: 'Maglia Chi bellezza ’e paisà', priceCents: 1800 });
    expect(item.variants.map((v) => [v.label, v.sold])).toEqual([
      ['S', 0],
      ['XL', 2],
    ]);
    // Già importati: una seconda volta si rifiuta.
    expect(await codeOf(importMerchFromProducts(owner, { productIds: [s.id], name: 'Doppione' }))).toBe('CONFLICT');
  });
});
