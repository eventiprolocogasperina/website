// Rendiconto per cassa su un Postgres vero (npm run test:db). Usa anni lontani (2029-2032) perché
// il calcolo somma tutti gli incassi e i costi dell'anno, anche quelli degli altri test.
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { BANK, CASH, lineDetails } from '@/lib/modello-d';
import { payments } from '@/server/db/schema';
import { createCost } from '@/server/domain/costs';
import { DomainError } from '@/server/domain/errors';
import { createOrder } from '@/server/domain/orders';
import { recordPayment } from '@/server/domain/payments';
import { anon, buyer, createEdition, key, owner, roleOn, system } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';
import { modelXlsx } from './excel';
import { fundraisingOf } from './export';
import { approveYear, createEntry, getRendiconto, importModel, listYears, reopenYear, saveYearSettings, setEditionSection, setOverride, voidEntry } from './index';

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

const settings = { header: 'Associazione di prova', approvedOn: null, legalRepresentative: null, treasurer: null, openingCashCents: null, openingBankCents: null };

describe.skipIf(!enabled)('rendiconto per cassa', () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it('compila le voci da incassi, costi pagati e prima nota, con i saldi e la quadratura', async () => {
    const f = await createEdition();
    const o = await createOrder(anon, { editionId: f.edition.id, channel: 'online', customer: buyer, lines: [{ productId: f.ticket.id, quantity: 4, sessionId: f.day2.id }], idempotencyKey: key() });
    const p = await recordPayment(system, { orderId: o.id, method: 'nexi', amountCents: 2_000, status: 'succeeded', providerRef: `rendiconto-${o.id}` });
    await getDb().update(payments).set({ receivedAt: new Date('2031-06-01T10:00:00Z') }).where(eq(payments.orderId, o.id));
    expect(p).toBeTruthy();
    await createCost(owner, f.slug, { spentOn: '2031-05-20', category: 'Noleggi', description: 'Gazebo', amountCents: 700, paymentMethod: 'cash', paid: true, paidAt: '2031-06-02' });
    await createCost(owner, null, { spentOn: '2031-01-10', category: 'Assicurazioni', description: 'Polizza', amountCents: 300, paymentMethod: 'bank_transfer', paid: false });
    await createEntry(owner, { entryDate: '2031-03-01', line: 'A.E1', description: 'Quote soci', amountCents: 5_000, account: 'cash' });
    await createEntry(owner, { entryDate: '2031-12-31', line: 'D.U1', description: 'Commissioni Nexi', amountCents: 50, account: 'bank' });
    await createEntry(owner, { entryDate: '2031-07-01', line: 'transfer', description: 'Versamento contanti', amountCents: 1_000, account: 'cash' });
    const wrong = await createEntry(owner, { entryDate: '2031-07-02', line: 'A.E4', description: 'Doppione', amountCents: 999, account: 'cash' });
    await voidEntry(owner, wrong.id, 'Registrato due volte');

    const r = await getRendiconto(owner, 2031);
    // Senza scelta né edizioni dello stesso format: attività diverse (B).
    expect(r.editions[0]).toMatchObject({ section: 'B', sectionSource: 'suggested', incomeCents: 2_000, costCents: 700 });
    expect(r.values).toMatchObject({ 'B.E3': 2_000, 'B.U3': 700, 'A.E1': 5_000, 'D.U1': 50, [CASH]: 3_300, [BANK]: 2_950 });
    expect(r.values['A.E4']).toBeUndefined();
    expect(r.values['A.U2']).toBeUndefined(); // il costo da pagare non entra
    expect(r.unpaidCosts).toBe(1);
    expect(r.quadrature.differenceCents).toBe(0);
    expect((await listYears(owner)).map((y) => y.year)).toContain(2031);

    // Dettaglio di ogni riga (versione con note): le voci sommano all'importo della riga.
    const details = lineDetails(r.values, r.sources);
    for (const d of details.filter((x) => x.key !== CASH && x.key !== BANK)) expect(d.differenceCents).toBe(0);
    expect(details.find((d) => d.key === 'B.U3')?.items).toEqual([expect.objectContaining({ label: 'Gazebo', cents: 700, date: '2031-06-02' })]);
    expect(details.find((d) => d.key === 'A.E1')?.items).toEqual([expect.objectContaining({ label: 'Quote soci', entryId: expect.any(String) })]);
    expect(details.find((d) => d.key === 'B.E3')?.items).toEqual([expect.objectContaining({ cents: 2_000, label: expect.stringContaining('Nexi') })]);

    await setEditionSection(owner, f.edition.id, 'C_OCC');
    const c = await getRendiconto(owner, 2031);
    expect(c.values).toMatchObject({ 'C.E2': 2_000, 'C.U2': 700 });
    expect(fundraisingOf(c)).toEqual([expect.objectContaining({ inCents: 2_000, outCents: 700 })]);
  });

  it('approva solo con data e quadratura; poi blocca la prima nota e fa da confronto per l’anno dopo', async () => {
    await setOverride(owner, 2031, CASH, 3_200);
    expect((await getRendiconto(owner, 2031)).quadrature.differenceCents).toBe(100);
    expect(await errorCode(approveYear(owner, 2031))).toBe('VALIDATION');
    await setOverride(owner, 2031, CASH, null);
    expect(await errorCode(approveYear(owner, 2031))).toBe('VALIDATION'); // manca la data
    await saveYearSettings(owner, 2031, { ...settings, approvedOn: '2032-04-28' });
    await approveYear(owner, 2031);

    expect(await errorCode(createEntry(owner, { entryDate: '2031-08-01', line: 'A.E4', description: 'Tardiva', amountCents: 10, account: 'cash' }))).toBe('CONFLICT');
    expect(await errorCode(setOverride(owner, 2031, 'A.E4', 10))).toBe('CONFLICT');
    const next = await getRendiconto(owner, 2032);
    expect(next.previous?.['C.E2']).toBe(2_000);
    expect(next.opening).toMatchObject({ cash: 3_300, bank: 2_950, fromPrevious: true });

    expect(await errorCode(reopenYear(roleOn('admin', null), 2031, 'Correzione'))).toBe('FORBIDDEN');
    await reopenYear(owner, 2031, 'Correzione chiesta dal commercialista');
    expect((await getRendiconto(owner, 2031)).status).toBe('draft');
  });

  it('importa un Modello D in Excel: diventa confronto e saldi d’apertura dell’anno dopo', async () => {
    const values = { 'A.E1': 88_000, 'A.U1': 50_000, [CASH]: 30_000, [BANK]: 8_000 };
    const bytes = modelXlsx({ year: 2029, header: 'Associazione di prova', values, previous: { [CASH]: 0, [BANK]: 0 }, openingCents: 0, approvedOn: '2030-04-30', legalRepresentative: 'Mario Rossi', treasurer: null });
    expect(await importModel(owner, { bytes })).toEqual({ year: 2029 });
    const imported = await getRendiconto(owner, 2029);
    expect(imported).toMatchObject({ status: 'imported', approvedOn: '2030-04-30', legalRepresentative: 'Mario Rossi' });
    expect(imported.values['A.E1']).toBe(88_000);
    const next = await getRendiconto(owner, 2030);
    expect(next.previous?.['A.E1']).toBe(88_000);
    expect(next.opening).toMatchObject({ cash: 30_000, bank: 8_000 });
    expect(await errorCode(importModel(owner, { bytes: Buffer.from('non è un excel') }))).toBe('VALIDATION');
  });

  it('è solo per titolare e amministratori', async () => {
    for (const role of ['event_manager', 'editor', 'cashier'] as const) expect(await errorCode(getRendiconto(roleOn(role, null), 2031))).toBe('FORBIDDEN');
    expect((await getRendiconto(roleOn('admin', null), 2031)).year).toBe(2031);
  });
});
