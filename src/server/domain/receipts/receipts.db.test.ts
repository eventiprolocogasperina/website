// Ricevute dei contributi sul database (npm run test:db): numerazione, idempotenza, diritto alla
// ricevuta, permessi dell'invio e contenuto.
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Ctx } from '@/server/auth/context-shared';
import { auditLog, devices, receipts } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';
import { createOrder, type CreateOrderInput } from '@/server/domain/orders';
import { ensureReceipt, getReceiptView, issueReceipt, issueReceiptForCustomer, receiptPdfForAdmin, renderReceiptPdf } from '@/server/domain/receipts';
import { anon, buyer, createEdition, key, owner, roleOn, type Fixture } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';

const enabled = !!process.env.TEST_DATABASE_URL;
const person = { kind: 'person', firstName: 'Mario', lastName: 'Rossi', company: '', taxCode: 'rssmra80a01h501u', email: 'Mario@Example.com', address: '' };
const entity = { kind: 'entity', firstName: 'x', lastName: 'y', company: 'Comune di Gasperina', taxCode: '03923590792', email: 'ufficio@comune.it', address: 'Piazza del Municipio' };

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

  it('il PDF si crea solo dopo aver inserito il destinatario', async () => {
    const r = await pos(3);
    const before = await getReceiptView(r.id);
    expect(before).toMatchObject({ recipient: null, recipientInput: null, methods: 'Contanti', stampText: null, orderCode: r.code });
    expect(before!.issuer.taxCode).toBe('99330790793');
    expect(before!.legalText).toContain('art. 86');
    expect(before!.logo).toMatch(/^data:image\/png;base64,/);
    expect(await errorCode(renderReceiptPdf(before!))).toBe('CONFLICT');
    expect(await errorCode(receiptPdfForAdmin(owner, r.id))).toBe('CONFLICT');

    await issueReceipt(owner, { orderId: r.id, recipient: person });
    const v = await getReceiptView(r.id);
    expect(v!.recipient).toEqual({ name: 'Mario Rossi', taxCodeLabel: 'C.F. RSSMRA80A01H501U', address: null, email: 'mario@example.com' });
    const { pdf } = await receiptPdfForAdmin(owner, r.id);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('destinatario non valido rifiutato; un ente perde nome e cognome; nel registro niente dati personali', async () => {
    const r = await pos();
    expect(await errorCode(issueReceipt(owner, { orderId: r.id, recipient: { ...person, taxCode: 'RSSMRA80A01H501X' } }).catch((e) => { throw (e.name === 'ZodError' ? new DomainError('VALIDATION') : e); }))).toBe('VALIDATION');
    await issueReceipt(owner, { orderId: r.id, recipient: entity });
    const [row] = await getDb().select().from(receipts).where(eq(receipts.orderId, r.id));
    expect(row).toMatchObject({ recipientKind: 'entity', recipientFirstName: null, recipientLastName: null, recipientCompany: 'Comune di Gasperina', recipientTaxCode: '03923590792' });
    expect((await getReceiptView(r.id))!.recipient!.taxCodeLabel).toBe('C.F./P.IVA 03923590792');
    const log = await getDb().select().from(auditLog).where(and(eq(auditLog.action, 'order.receipt_recipient_set'), eq(auditLog.entityId, r.id)));
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log[0].after)).not.toContain('03923590792');
  });

  it('invio: la cassa solo sulla sua edizione, l’admin con orders.resend', async () => {
    const r = await pos();
    expect(await errorCode(issueReceipt(roleOn('cashier', f.slug), { orderId: r.id, recipient: person, send: true }))).toBe('FORBIDDEN');
    expect(await issueReceipt(await phone(f.slug), { orderId: r.id, recipient: person, send: true })).toMatchObject({ to: 'mario@example.com' });
    const other = await createEdition();
    expect(await errorCode(issueReceipt(await phone(other.slug), { orderId: r.id, recipient: person, send: true }))).toBe('FORBIDDEN');
    const log = await getDb().select().from(auditLog).where(and(eq(auditLog.action, 'order.receipt_sent'), eq(auditLog.entityId, r.id)));
    expect(log).toHaveLength(1);
  });

  it('il cliente intesta la ricevuta e se la fa mandare; niente ricevuta per un ordine non pagato', async () => {
    const r = await createOrder(owner, { editionId: f.edition.id, channel: 'admin', payNow: 'cash', customer: buyer, lines: [{ productId: f.ticket.id, quantity: 1, sessionId: f.day2.id }], idempotencyKey: key() });
    const draft = (await getReceiptView(r.id))!.recipientDraft;
    expect(draft).toMatchObject({ kind: 'person', firstName: 'Mario', lastName: 'Rossi', email: 'mario.rossi@example.com' });
    expect(await issueReceiptForCustomer(r.id, person, true)).toMatchObject({ number: expect.stringMatching(/\//) });
    expect(await errorCode(issueReceiptForCustomer((await online()).id, person, false))).toBe('CONFLICT');
  });
});
