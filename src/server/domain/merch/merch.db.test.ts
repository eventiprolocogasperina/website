// Merchandising su un Postgres vero: catalogo con varianti, carichi e conteggi, prenotazioni a mano
// (in attesa, pagate, consegnate, annullate) e vendite agli eventi sommate nella stessa scheda.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MERCH_EDITION_SLUG } from '@/lib/merch';
import { editions, payments, products } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';
import { listEditions } from '@/server/domain/editions';
import { createOrder } from '@/server/domain/orders';
import { createEdition, key, owner, roleOn, type Fixture } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';
import {
  adjustMerchStock,
  bringMerchToEdition,
  cancelMerchOrder,
  createMerchOrder,
  getMerchOverview,
  linkProductToMerch,
  listMerchOrders,
  payMerchOrder,
  saveMerchItem,
  setMerchDelivered,
} from './index';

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

describe.skipIf(!enabled)('merchandising', () => {
  let f: Fixture;
  let itemId: string;
  let m: string;
  let l: string;
  const variant = async (label: string) => (await getMerchOverview(owner)).items.find((i) => i.id === itemId)!.variants.find((v) => v.label === label)!;

  beforeAll(async () => {
    f = await createEdition();
    ({ id: itemId } = await saveMerchItem(owner, null, {
      name: 'T-shirt Pro Loco',
      priceCents: 1500,
      costCents: 600,
      active: true,
      variants: [
        { label: 'M', active: true },
        { label: 'L', active: true },
      ],
    }));
    const ov = await getMerchOverview(owner);
    m = ov.items.find((i) => i.id === itemId)!.variants.find((v) => v.label === 'M')!.id;
    l = ov.items.find((i) => i.id === itemId)!.variants.find((v) => v.label === 'L')!.id;
  });
  afterAll(async () => {
    await closeTestDb();
  });

  it('crea l’edizione nascosta con un prodotto per variante, fuori dal selettore delle edizioni', async () => {
    const [ed] = await getDb().select().from(editions).where(eq(editions.slug, MERCH_EDITION_SLUG));
    expect(ed.status).toBe('published');
    const ps = await getDb().select().from(products).where(eq(products.editionId, ed.id));
    expect(
      ps
        .filter((p) => p.name.startsWith('T-shirt Pro Loco'))
        .map((p) => p.name)
        .sort(),
    ).toEqual(['T-shirt Pro Loco · L', 'T-shirt Pro Loco · M']);
    expect(ps.filter((p) => p.name.startsWith('T-shirt Pro Loco')).every((p) => p.channels.length === 0 && p.priceCents === 1500)).toBe(true);
    expect((await listEditions()).some((e) => e.slug === MERCH_EDITION_SLUG)).toBe(false);
  });

  it('carico e conteggio cambiano il magazzino; la rettifica senza motivo si rifiuta', async () => {
    await adjustMerchStock(owner, m, { mode: 'load', quantity: 10 });
    await adjustMerchStock(owner, l, { mode: 'load', quantity: 5 });
    expect(
      (
        await adjustMerchStock(owner, m, {
          mode: 'count',
          quantity: 9,
          reason: 'conteggio',
        })
      ).inStock,
    ).toBe(9);
    await expect(adjustMerchStock(owner, m, { mode: 'correction', quantity: -1 })).rejects.toThrow();
    expect((await variant('M')).inStock).toBe(9);
  });

  it('prenotazione non pagata: prenotata, da incassare; consegna e incasso la chiudono', async () => {
    const toCollect = (await getMerchOverview(owner)).totals.toCollectCents;
    const r = await createMerchOrder(owner, {
      contactName: 'Anna Bianchi',
      contactPhone: '333 1234567',
      lines: [{ variantId: m, quantity: 2 }],
      payment: 'none',
      delivered: false,
      idempotencyKey: key(),
    });
    let v = await variant('M');
    expect(v).toMatchObject({ inStock: 9, reserved: 2, available: 7, sold: 0 });
    const ov = await getMerchOverview(owner);
    expect(ov.totals.toCollectCents - toCollect).toBe(3000);
    expect((await listMerchOrders(owner, { open: true })).map((o) => o.code)).toContain(r.code);

    await payMerchOrder(owner, r.orderId, 'bank_transfer');
    await setMerchDelivered(owner, r.orderId, true);
    v = await variant('M');
    expect(v).toMatchObject({
      inStock: 7,
      reserved: 0,
      sold: 2,
      revenueCents: 3000,
    });
    expect((await listMerchOrders(owner, { open: true })).map((o) => o.code)).not.toContain(r.code);
    const pay = await getDb().select().from(payments).where(eq(payments.orderId, r.orderId));
    expect(pay.map((p) => p.method)).toEqual(['bank_transfer']);
  });

  it('vendita in contanti già consegnata e retry con la stessa chiave: un solo ordine', async () => {
    const k = key();
    const input = {
      contactName: 'Luca Verdi',
      lines: [{ variantId: l, quantity: 1 }],
      payment: 'cash' as const,
      delivered: true,
      idempotencyKey: k,
    };
    const a = await createMerchOrder(owner, input);
    const b = await createMerchOrder(owner, input);
    expect(b.orderId).toBe(a.orderId);
    expect(await variant('L')).toMatchObject({
      inStock: 4,
      sold: 1,
      revenueCents: 1500,
    });
  });

  it('annullo di una prenotazione: i pezzi tornano disponibili', async () => {
    const r = await createMerchOrder(owner, {
      contactName: 'Pia Neri',
      lines: [{ variantId: l, quantity: 3 }],
      payment: 'none',
      delivered: false,
      idempotencyKey: key(),
    });
    expect((await variant('L')).reserved).toBe(3);
    await cancelMerchOrder(owner, r.orderId, 'non la vuole più');
    expect((await variant('L')).reserved).toBe(0);
  });

  it('porta a un evento: la vendita in cassa scala lo stesso magazzino e compare per evento e canale', async () => {
    expect((await bringMerchToEdition(owner, itemId, f.slug)).added).toBe(2);
    expect((await bringMerchToEdition(owner, itemId, f.slug)).added).toBe(0);
    const [p] = await getDb()
      .select()
      .from(products)
      .where(eq(products.merchVariantId, m))
      .then((ps) => ps.filter((x) => x.editionId === f.edition.id));
    expect(p.channels).toEqual(['pos']);
    await createOrder(owner, {
      editionId: f.edition.id,
      channel: 'admin',
      lines: [{ productId: p.id, quantity: 3 }],
      idempotencyKey: key(),
      payNow: 'cash',
    });
    const v = await variant('M');
    expect(v).toMatchObject({ inStock: 4, sold: 5, revenueCents: 7500 });
    const ov = await getMerchOverview(owner);
    expect(ov.breakdown.find((b) => b.editionSlug === f.slug)).toMatchObject({
      quantity: 3,
      cents: 4500,
    });
    const it0 = ov.items.find((i) => i.id === itemId)!;
    expect(it0.marginCents).toBe(it0.revenueCents - 600 * it0.sold);
  });

  it('un prodotto merch già esistente in un evento si collega a una variante', async () => {
    const [old] = await getDb()
      .insert(products)
      .values({
        editionId: f.edition.id,
        kind: 'merch',
        name: 'Maglietta vecchia',
        priceCents: 1000,
        channels: ['pos'],
      })
      .returning();
    await createOrder(owner, {
      editionId: f.edition.id,
      channel: 'admin',
      lines: [{ productId: old.id, quantity: 1 }],
      idempotencyKey: key(),
      payNow: 'cash',
    });
    const before = (await variant('L')).sold;
    // Nello stesso evento la L è già collegata a un altro prodotto.
    expect(await codeOf(linkProductToMerch(owner, { productId: old.id, variantId: l }))).toBe('CONFLICT');
    const [other] = await getDb()
      .insert(products)
      .values({
        editionId: (await createEdition()).edition.id,
        kind: 'merch',
        name: 'Maglietta 2025',
        priceCents: 1000,
        channels: ['pos'],
      })
      .returning();
    await linkProductToMerch(owner, { productId: other.id, variantId: l });
    expect((await variant('L')).sold).toBe(before);
  });

  it('permessi: un cassiere non vede né modifica il merch; un responsabile d’evento non registra prenotazioni', async () => {
    const cashier = roleOn('cashier', f.slug);
    expect(await codeOf(getMerchOverview(cashier))).toBe('FORBIDDEN');
    const manager = roleOn('event_manager', f.slug);
    expect(
      await codeOf(
        saveMerchItem(manager, null, {
          name: 'Borraccia',
          priceCents: 800,
          active: true,
          variants: [{ label: '', active: true }],
        }),
      ),
    ).toBe('FORBIDDEN');
    expect(
      await codeOf(
        createMerchOrder(manager, {
          contactName: 'X Y',
          lines: [{ variantId: m, quantity: 1 }],
          payment: 'none',
          delivered: false,
          idempotencyKey: key(),
        }),
      ),
    ).toBe('FORBIDDEN');
  });
});
