// Area soci su un Postgres vero (npm run test:db): domanda con carta e in contanti, esito Nexi,
// ammissione con numero, rifiuto con quota da restituire, codici soci per edizione (un uso, un
// biglietto, solo con l'email del socio), area personale e verifica della tessera.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { associationMembers, discountsV2, editions, membershipFees } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';
import { deliverEmail } from '@/server/email/send';
import { resultMac } from '@/server/integrations/nexi/mac';
import { anon, createEdition, key, owner, roleOn, type Fixture } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';

process.env.NEXI_ALIAS = 'ALIAS_TEST';
process.env.NEXI_MAC_KEY = 'chiave-di-test';
process.env.AUTH_SECRET ??= 'segreto-di-test';

const soci = await import('./index');
const { syncMemberCodes, memberCodesView } = await import('@/modules/member-codes/server');
const { paymentForm, processResult } = await import('@/server/integrations/nexi');
const { createOrder } = await import('@/server/domain/orders');
const { setTelegramClient } = await import('@/server/integrations/telegram');
const telegram = vi.fn(async (_chat: string, _text: string) => true);
setTelegramClient({ sendMessage: telegram });

const enabled = !!process.env.TEST_DATABASE_URL;

async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    if ((e as { name?: string }).name === 'ZodError') return 'ZOD';
    throw e;
  }
  return 'nessun errore';
}

const letters = () =>
  Array.from({ length: 6 }, () => 'BCDFGHLMNPRSTVZ'[Math.floor(Math.random() * 15)]).join('');
const person = (email: string, over: Record<string, unknown> = {}) => ({
  firstName: 'Anna',
  lastName: 'Bianchi',
  birthPlace: 'Catanzaro',
  birthDate: '1990-05-04',
  taxCode: `${letters()}90E44C352X`,
  city: 'Gasperina',
  address: 'Via Roma',
  phone: '+39 333 7654321',
  email,
  memberType: 'ordinario' as const,
  statute: true as const,
  privacy: true as const,
  ...over,
});

function nexiResult(fields: Record<string, string>, over: Record<string, string> = {}) {
  const p: Record<string, string> = { codTrans: fields.codTrans, esito: 'OK', importo: fields.importo, divisa: 'EUR', data: '20261229', orario: '120000', codAut: 'A1', ...over };
  p.mac = resultMac(p, 'chiave-di-test');
  return p;
}

const memberByToken = async (token: string) => (await getDb().select().from(associationMembers).where(eq(associationMembers.accessToken, token)))[0];
const feesOf = (memberId: string) => getDb().select().from(membershipFees).where(eq(membershipFees.memberId, memberId));

describe.skipIf(!enabled)('area soci', () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await createEdition();
  });
  afterAll(async () => {
    await closeTestDb();
  });

  it('domanda con carta: dopo l’esito Nexi la quota è pagata con ricevuta e la domanda è da valutare', async () => {
    const start = await soci.applyForMembership(person('Anna.Card@Example.com', { memberType: 'sostenitore', extraEuro: 5 }));
    expect(start).toMatchObject({ totalCents: 2500, cash: false });
    const m = await memberByToken(start.token);
    expect(m).toMatchObject({ status: 'awaiting_payment', email: 'anna.card@example.com', number: null });

    // Importo sbagliato: resta da pagare.
    const form = paymentForm({ code: start.code, totalCents: start.totalCents });
    expect(await processResult(nexiResult(form.fields, { importo: '100' }), 'server')).toMatchObject({ outcome: 'amount_mismatch', fee: { token: start.token } });
    expect((await feesOf(m.id))[0].status).toBe('pending');

    const ok = nexiResult(form.fields);
    expect(await processResult(ok, 'server')).toMatchObject({ ok: true, outcome: 'succeeded', fee: { token: start.token } });
    expect(await processResult(ok, 'browser')).toMatchObject({ outcome: 'succeeded' });
    const [fee] = await feesOf(m.id);
    expect(fee).toMatchObject({ status: 'paid', method: 'nexi', totalCents: 2500, extraCents: 500 });
    expect(fee.receiptNumber).toBeGreaterThan(0);
    expect((await memberByToken(start.token)).status).toBe('applied');
    expect(telegram.mock.calls.some(([, t]) => t.includes(start.code) && !t.includes('Anna'))).toBe(true);
    expect(await soci.feeReceiptForMember(start.token, fee.id)).toMatchObject({ fileName: expect.stringMatching(/^ricevuta-\d{4}-\d{4,}\.pdf$/) });

    // Una seconda domanda con lo stesso codice fiscale non passa.
    expect(await errorCode(soci.applyForMembership(person('altra@example.com', { taxCode: m.taxCode })))).toBe('CONFLICT');
  });

  it('domanda in contanti: l’admin segna la quota e poi ammette, con numeri progressivi', async () => {
    const start = await soci.applyForMembership(person('luca@example.com', { firstName: 'Luca', payment: 'cash' }));
    expect(start.cash).toBe(true);
    const m = await memberByToken(start.token);
    expect(await errorCode(soci.admitMember(owner, { id: m.id, notify: false }))).toBe('CONFLICT');
    expect(await errorCode(soci.recordFeePayment(roleOn('cashier', null), { memberId: m.id, year: 2026, method: 'cash' }))).toBe('FORBIDDEN');
    // La quota da pagare della domanda è dell'anno della domanda: si registra quella.
    const pending = (await feesOf(m.id)).find((x) => x.status === 'pending')!;
    await soci.recordFeePayment(owner, { memberId: m.id, year: pending.year, method: 'cash' });
    expect((await memberByToken(start.token)).status).toBe('applied');
    const first = await soci.admitMember(owner, { id: m.id, notify: true });
    const other = await soci.addMemberManually(owner, { ...person('pino@example.com', { firstName: 'Pino' }), admitted: true });
    const [o] = await getDb().select().from(associationMembers).where(eq(associationMembers.id, other.id));
    expect(o.number).toBe(first.number + 1);
  });

  it('rifiuto: la quota pagata diventa da restituire e poi restituita', async () => {
    const start = await soci.applyForMembership(person('rifiuto@example.com'));
    await processResult(nexiResult(paymentForm({ code: start.code, totalCents: start.totalCents }).fields), 'server');
    const m = await memberByToken(start.token);
    expect(await errorCode(soci.rejectMember(owner, { id: m.id, reason: '', notify: false }))).toBe('ZOD');
    await soci.rejectMember(owner, { id: m.id, reason: 'Non residente e senza legami con il paese', notify: true });
    const [fee] = await feesOf(m.id);
    expect(fee.status).toBe('refund_due');
    await soci.markFeeRefunded(owner, { feeId: fee.id, note: 'Storno dal portale Nexi' });
    expect((await feesOf(m.id))[0].status).toBe('refunded');
    expect((await soci.getMemberArea(start.token))?.endReason).toContain('Non residente');
  });

  it('rifiuto: l’email ricorda il ricorso all’Assemblea entro 60 giorni; chi è escluso rifà domanda solo con il flag', async () => {
    const p = person('escluso@example.com', { firstName: 'Ugo', payment: 'cash' });
    const start = await soci.applyForMembership(p);
    const m = await memberByToken(start.token);
    await soci.rejectMember(owner, { id: m.id, reason: 'Domanda incompleta', notify: true });
    const mails = JSON.stringify((deliverEmail as unknown as { mock: { calls: unknown[][] } }).mock.calls.at(-1));
    expect(mails).toContain('Entro 60 giorni');
    expect(mails).toContain('Assemblea dei soci');
    // Chi è stato respinto può rifare domanda; chi è stato escluso (art. 5.2) solo con il flag.
    const again = await soci.applyForMembership(p);
    const m2 = await memberByToken(again.token);
    const pending = (await feesOf(m2.id)).find((x) => x.status === 'pending')!;
    await soci.recordFeePayment(owner, { memberId: m2.id, year: pending.year, method: 'cash' });
    await soci.admitMember(owner, { id: m2.id, notify: false });
    expect(await errorCode(soci.setCanReapply(owner, { id: m2.id, allowed: true }))).toBe('CONFLICT');
    await soci.endMembership(owner, { id: m2.id, kind: 'excluded', reason: 'Comportamento contrario allo statuto' });
    expect(await errorCode(soci.applyForMembership(p))).toBe('CONFLICT');
    expect(await errorCode(soci.setCanReapply(roleOn('cashier', null), { id: m2.id, allowed: true }))).toBe('FORBIDDEN');
    await soci.setCanReapply(owner, { id: m2.id, allowed: true });
    expect((await soci.applyForMembership(p)).token).not.toBe(again.token);
  });

  it('minorenne: serve il genitore; la quota e l’ammissione aspettano la sua conferma', async () => {
    const young = new Date();
    young.setFullYear(young.getFullYear() - 15);
    const p = person('ragazzo@example.com', { firstName: 'Teo', birthDate: young.toISOString().slice(0, 10), payment: 'cash' });
    expect(await errorCode(soci.applyForMembership(p))).toBe('VALIDATION');
    const start = await soci.applyForMembership({ ...p, guardianName: 'Rosa Bianchi', guardianEmail: 'Rosa@Example.com' });
    expect(start.guardian).toBe(true);
    const m = await memberByToken(start.token);
    expect(m).toMatchObject({ guardianEmail: 'rosa@example.com', guardianConfirmedAt: null });
    expect((await soci.getMemberArea(start.token))?.waitingGuardian).toBe('rosa@example.com');
    expect(await errorCode(soci.startFeePayment(start.token))).toBe('CONFLICT');
    expect((await soci.guardianRequest(m.guardianToken!))).toMatchObject({ name: 'Rosa Bianchi', confirmed: false });
    expect(await soci.guardianRequest('token-sbagliato')).toBeNull();
    await soci.confirmGuardian(m.guardianToken!);
    expect((await soci.guardianRequest(m.guardianToken!))?.confirmed).toBe(true);
    expect((await soci.getMemberArea(start.token))?.waitingGuardian).toBeNull();
    const pending = (await feesOf(m.id)).find((x) => x.status === 'pending')!;
    await soci.recordFeePayment(owner, { memberId: m.id, year: pending.year, method: 'cash' });
    await soci.admitMember(owner, { id: m.id, notify: false });
  });

  it('codici soci: solo per chi è in regola, un uso, un biglietto, solo con la sua email', async () => {
    const member = await soci.addMemberManually(owner, { ...person('socio@example.com', { firstName: 'Socio' }), admitted: true });
    const late = await soci.addMemberManually(owner, { ...person('ritardo@example.com'), admitted: true });
    await soci.recordFeePayment(owner, { memberId: member.id, year: 2026, method: 'cash' });
    expect(late.id).toBeTruthy();

    expect(await errorCode(syncMemberCodes(owner, f.slug))).toBe('VALIDATION');
    await getDb()
      .update(editions)
      .set({ moduleSettings: { 'member-codes': { kind: 'percent', value: 50 } } })
      .where(eq(editions.id, f.edition.id));
    const r = await syncMemberCodes(owner, f.slug);
    expect(r.created).toBeGreaterThanOrEqual(1);
    const [code] = await getDb().select().from(discountsV2).where(eq(discountsV2.memberId, member.id));
    expect(code).toMatchObject({ editionId: f.edition.id, maxUses: 1, maxUnits: 1, value: 50, appliesToProductIds: [f.ticket.id] });
    expect(await getDb().select().from(discountsV2).where(eq(discountsV2.memberId, late.id))).toHaveLength(0);
    expect((await memberCodesView(owner, f.slug)).codes.some((c) => c.code === code.code)).toBe(true);

    const order = (email: string) =>
      createOrder(anon, {
        editionId: f.edition.id,
        channel: 'online',
        sessionId: f.day2.id,
        lines: [{ productId: f.ticket.id, quantity: 3 }],
        customer: { name: 'Socio', email, phone: null, marketingConsent: false },
        discountCode: code.code,
        idempotencyKey: key(),
      });
    expect(await errorCode(order('qualcuno@example.com'))).toBe('DISCOUNT_INVALID');
    const ok = await order('SOCIO@example.com');
    expect(ok.totalCents).toBe(1500 - 250);
    expect(await errorCode(order('socio@example.com'))).toBe('DISCOUNT_INVALID');

    // Dopo l'uso il codice resta com'è anche se lo sconto cambia.
    await getDb()
      .update(editions)
      .set({ moduleSettings: { 'member-codes': { kind: 'fixed', value: 2 } } })
      .where(eq(editions.id, f.edition.id));
    await syncMemberCodes(owner, f.slug);
    expect((await getDb().select().from(discountsV2).where(eq(discountsV2.id, code.id)))[0].value).toBe(50);

    const [m] = await getDb().select().from(associationMembers).where(eq(associationMembers.id, member.id));
    const area = (await soci.getMemberArea(m.accessToken))!;
    expect(area.codes[0]).toMatchObject({ code: code.code, used: true });
    const check = await soci.verifyCard(area.cardCode!, new Date('2026-12-29T12:00:00Z'));
    expect(check).toMatchObject({ number: m.number, status: 'admitted', validYear: 2026 });
    expect(await soci.verifyCard('x'.repeat(20))).toBeNull();
  });

  it('il libro soci in CSV solo con il permesso', async () => {
    expect(await errorCode(soci.exportRegisterCsv(roleOn('cashier', null)))).toBe('FORBIDDEN');
    const csv = await soci.exportRegisterCsv(owner);
    expect(csv.startsWith('\uFEFFNumero;Stato')).toBe(true);
  });
});
