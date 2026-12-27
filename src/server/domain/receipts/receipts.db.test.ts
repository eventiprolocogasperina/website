// Ricevute dei contributi sul database (npm run test:db): numerazione, idempotenza, diritto alla
// ricevuta, permessi dell'invio e contenuto.
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Ctx } from '@/server/auth/context-shared';
import { auditLog, devices, receipts } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';
import { createOrder, type CreateOrderInput } from '@/server/domain/orders';
import { ensureReceipt, getReceiptView, renderReceiptPdf, sendReceipt, sendReceiptToCustomer } from '@/server/domain/receipts';
import { anon, buyer, createEdition, key, owner, roleOn, type Fixture } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';

const enabled = !!process.env.TEST_DATABASE_URL;

async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'nessun errore';
}

describe.skipIf(!enabled)('ricevute dei contributi', () => {
  let f: Fixture;
  const pos = (quantity = 1) => createOrder(roleOn('cashier', f.slug), { editionId: f.edition.id, channel: 'pos', lines: [{ productId: f.drink.id, quantity }], idempotencyKey: key() });
  const online = (over: Partial<CreateOrderInput> = {}) =>
    createOrder(anon, { editionId: f.edition.id, channel: 'online', customer: buyer, lines: [{ productId: f.ticket.id, quantity: 1, sessionId: f.day2.id }], idempotencyKey: key(), ...over });

  async function phone(slug: string): Promise<Ctx> {
    const [d] = await getDb().insert(devices).values({ name: 'Cassa', tokenHash: randomUUID(), editionSlug: slug, kind: 'pos' }).returning();
    return { user: null, device: { id: d.id, name: 'Cassa', edition: slug, kind: 'pos' }, legacy: false, grants: [{ role: 'cashier', edition: slug }], ip: null };
  }

  beforeAll(async () => {
    f = await createEdition();
  });
  afterAll(async () => {
    await closeTestDb();
  });

  it('un contributo in cassa riceve un numero, sempre lo stesso', async () => {
    const r = await pos(2);
    const a = await ensureReceipt(r.id);
    const b = await ensureReceipt(r.id);
    expect(a).not.toBeNull();
    expect(b).toEqual(a);
    expect(await getDb().select().from(receipts).where(eq(receipts.orderId, r.id))).toHaveLength(1);
  });

  it('numeri progressivi senza doppioni anche con richieste in parallelo', async () => {
    const orders = await Promise.all([pos(), pos(), pos()]);
    const refs = await Promise.all(orders.flatMap((o) => [ensureReceipt(o.id), ensureReceipt(o.id)]));
    const numbers = [...new Set(refs.map((r) => r!.number))].sort((x, y) => x - y);
    expect(numbers).toHaveLength(3);
    expect(numbers[2] - numbers[0]).toBe(2);
  });

  it('niente ricevuta per ordini non pagati o omaggi a 0 €', async () => {
    expect(await ensureReceipt((await online()).id)).toBeNull();
    expect(await ensureReceipt((await createOrder(owner, { editionId: f.edition.id, channel: 'invite', customer: buyer, lines: [{ productId: f.ticket.id, quantity: 1, sessionId: f.day2.id }], idempotencyKey: key() })).id)).toBeNull();
  });

  it('il contenuto ha intestazione, righe, metodo e dicitura dell’art. 86', async () => {
    const r = await pos(3);
    const v = await getReceiptView(r.id);
    expect(v).toMatchObject({ orderCode: r.code, payerName: null, totalLabel: expect.stringContaining('3,00'), methods: 'Contanti', stampText: null });
    expect(v!.number).toMatch(/^\d{4}\/\d{4,}$/);
    expect(v!.issuer.taxCode).toBe('99330790793');
    expect(v!.legalText).toContain('art. 86');
    expect(v!.lines).toEqual([{ name: 'Acqua', quantity: 3, unitLabel: expect.any(String), totalLabel: expect.any(String) }]);
    const pdf = await renderReceiptPdf(v!);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('invio: la cassa solo sulla sua edizione e con l’indirizzo, l’admin anche all’email del cliente', async () => {
    const r = await pos();
    expect(await errorCode(sendReceipt(roleOn('cashier', f.slug), { orderId: r.id, email: 'a@b.it' }))).toBe('FORBIDDEN');
    const device = await phone(f.slug);
    expect(await sendReceipt(device, { orderId: r.id, email: 'Cliente@Esempio.it' })).toMatchObject({ to: 'cliente@esempio.it' });
    const other = await createEdition();
    const elsewhere = await phone(other.slug);
    expect(await errorCode(sendReceipt(elsewhere, { orderId: r.id, email: 'a@b.it' }))).toBe('FORBIDDEN');
    expect(await errorCode(sendReceipt(owner, { orderId: r.id }))).toBe('VALIDATION');
    const log = await getDb().select().from(auditLog).where(and(eq(auditLog.action, 'order.receipt_sent'), eq(auditLog.entityId, r.id)));
    expect(log).toHaveLength(1);
  });

  it('il cliente la riceve solo all’email dell’ordine', async () => {
    const r = await createOrder(owner, { editionId: f.edition.id, channel: 'admin', payNow: 'cash', customer: buyer, lines: [{ productId: f.ticket.id, quantity: 1, sessionId: f.day2.id }], idempotencyKey: key() });
    expect(await sendReceiptToCustomer(r.id)).toMatchObject({ number: expect.stringMatching(/\//) });
    expect(await errorCode(sendReceiptToCustomer((await online()).id))).toBe('CONFLICT');
  });
});
