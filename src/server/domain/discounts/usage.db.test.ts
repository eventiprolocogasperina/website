// Utilizzi dei codici sconto su un Postgres vero (npm run test:db): conteggi dagli ordini, ordini non
// pagati a parte, utilizzi del sistema di prima, filtri e permessi.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discountsV2, ordersV2 } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';
import { createOrder, type CreateOrderInput } from '@/server/domain/orders';
import { anon, buyer, createDiscount, createEdition, key, owner, type Fixture } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';

const { getDiscountUsage, listDiscountsWithUsage, listUsages } = await import('./usage');
const { deleteDiscountById, deleteUnusedDiscounts, setDiscountActive, simulateDiscount } = await import('@/server/domain/catalog');

const enabled = !!process.env.TEST_DATABASE_URL;
const none = { edition: null, from: null, to: null };

describe.skipIf(!enabled)('utilizzi dei codici sconto', () => {
  let f: Fixture;
  let discountId: string;
  let code: string;

  beforeAll(async () => {
    f = await createEdition();
    code = `UTIL${Date.now()}`;
    discountId = (await createDiscount({ code, value: 20, editionId: f.edition.id })).id;
    const input = (): CreateOrderInput => ({ editionId: f.edition.id, channel: 'online', customer: buyer, lines: [{ productId: f.ticket.id, quantity: 2, sessionId: f.day2.id }], idempotencyKey: key(), discountCode: code });
    const [paid, expired] = [await createOrder(anon, input()), await createOrder(anon, input())];
    await createOrder(anon, input()); // resta in attesa
    await getDb().update(ordersV2).set({ status: 'paid', paidAt: new Date() }).where(eq(ordersV2.id, paid.id));
    await getDb().update(ordersV2).set({ status: 'expired' }).where(eq(ordersV2.id, expired.id));
    // Due utilizzi copiati dal sistema di prima: solo il contatore, senza ordine.
    await getDb().update(discountsV2).set({ usedCount: sql`${discountsV2.usedCount} + 2` }).where(eq(discountsV2.id, discountId));
  });
  afterAll(closeTestDb);

  it('elenco: conta solo i pagati, gli altri a parte, più quelli di prima', async () => {
    const { discounts, totals } = await listDiscountsWithUsage(owner, none);
    const d = discounts.find((x) => x.id === discountId)!;
    expect(d).toMatchObject({ uses: 1, discountCents: 200, revenueCents: 800, notCounted: 2, legacyUses: 2, editionSlug: f.slug });
    expect(d.lastUsedAt).not.toBeNull();
    expect(totals.uses).toBeGreaterThanOrEqual(1);
  });

  it('con i filtri gli utilizzi di prima non si contano (non hanno data)', async () => {
    const { discounts } = await listDiscountsWithUsage(owner, { edition: f.slug, from: null, to: null });
    expect(discounts.find((x) => x.id === discountId)).toMatchObject({ uses: 1, legacyUses: 0 });
    const future = await listDiscountsWithUsage(owner, { edition: null, from: '2099-01-01', to: null });
    expect(future.discounts.find((x) => x.id === discountId)).toMatchObject({ uses: 0, notCounted: 0 });
  });

  it('dettaglio: utilizzi dal più recente, con cliente, occasione e stato', async () => {
    const d = await getDiscountUsage(owner, discountId, none);
    expect(d.usages).toHaveLength(3);
    expect(d.usages.filter((u) => u.counted)).toHaveLength(1);
    expect(d.usages[0].customer?.email).toBe('mario.rossi@example.com');
    expect(d.byOccasion).toEqual([{ editionSlug: f.slug, editionTitle: f.edition.title, sessionLabel: 'Dom 25 ott', uses: 1, discountCents: 200 }]);
    const all = await listUsages(owner, null, { edition: f.slug, from: null, to: null });
    expect(all.every((u) => u.discountCode === code)).toBe(true);
  });

  it('da Sconti si elimina solo un codice mai usato, anche se vale per tutte le edizioni', async () => {
    await expect(deleteDiscountById(owner, discountId)).rejects.toMatchObject({ code: 'CONFLICT' });
    const unused = await createDiscount({ code: `NUOVO${Date.now()}`, editionId: f.edition.id });
    const global = await createDiscount({ code: `TUTTE${Date.now()}`, editionId: null });
    expect((await listDiscountsWithUsage(owner, none)).discounts.find((x) => x.id === unused.id)?.deletable).toBe(true);
    await expect(deleteDiscountById(anon, global.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await deleteDiscountById(owner, unused.id);
    await deleteDiscountById(owner, global.id);
    const left = await getDb().select({ id: discountsV2.id }).from(discountsV2).where(sql`${discountsV2.id} in (${unused.id}, ${global.id})`);
    expect(left).toHaveLength(0);
  });

  it('un codice già usato si disattiva e si riattiva da Sconti', async () => {
    await setDiscountActive(owner, discountId, false);
    expect((await getDiscountUsage(owner, discountId, none)).discount).toMatchObject({ active: false, uses: 1 });
    await setDiscountActive(owner, discountId, true);
    expect((await getDiscountUsage(owner, discountId, none)).discount.active).toBe(true);
    await expect(setDiscountActive(anon, discountId, false)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('"Elimina i mai usati" toglie solo i codici senza utilizzi né ordini', async () => {
    const unused = await createDiscount({ code: `VUOTO${Date.now()}`, editionId: f.edition.id });
    await expect(deleteUnusedDiscounts(anon)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const { deleted } = await deleteUnusedDiscounts(owner);
    expect(deleted).toBeGreaterThanOrEqual(1);
    const ids = (await getDb().select({ id: discountsV2.id }).from(discountsV2)).map((r) => r.id);
    expect(ids).toContain(discountId);
    expect(ids).not.toContain(unused.id);
  });

  it('il simulatore calcola come il checkout, senza salvare nulla', async () => {
    const base = { code: '', kind: 'percent' as const, value: 20, maxUses: null, validFrom: null, validUntil: null, appliesToProductIds: [], active: true };
    const sim = await simulateDiscount(owner, f.slug, { ...base, lines: [{ productId: f.ticket.id, quantity: 2 }, { productId: f.drink.id, quantity: 1 }] });
    expect(sim).toMatchObject({ subtotalCents: 1100, discountCents: 220, totalCents: 880, noEffect: false, todayProblem: null });
    const onlyDrink = await simulateDiscount(owner, f.slug, { ...base, appliesToProductIds: [f.ticket.id], lines: [{ productId: f.drink.id, quantity: 1 }] });
    expect(onlyDrink).toMatchObject({ discountCents: 0, noEffect: true });
    const expired = await simulateDiscount(owner, f.slug, { ...base, kind: 'fixed', value: 300, validUntil: '2020-01-01', lines: [{ productId: f.ticket.id, quantity: 1 }] });
    expect(expired).toMatchObject({ discountCents: 300, todayProblem: 'è scaduto' });
    await expect(simulateDiscount(anon, f.slug, { ...base, lines: [{ productId: f.ticket.id, quantity: 1 }] })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('senza permessi niente utilizzi', async () => {
    await expect(listDiscountsWithUsage(anon, none)).rejects.toBeInstanceOf(DomainError);
    await expect(getDiscountUsage(owner, '00000000-0000-0000-0000-000000000000', none)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
