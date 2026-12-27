// Edizione "Solo cassa" su un Postgres vero (npm run test:db): creazione dalla procedura con la cassa
// copiata da un'edizione precedente, apertura diretta della cassa, niente vendita online né sito.
import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { cashRegisters, editions, products, quotaProducts, quotas, series, sessions } from '@/server/db/schema';
import { getCheckout } from '@/server/domain/checkout';
import { DomainError } from '@/server/domain/errors';
import { createOrder } from '@/server/domain/orders';
import { saveRegister } from '@/server/domain/cash/registers';
import { sell } from '@/server/domain/cash/sales';
import { openSession } from '@/server/domain/cash/sessions';
import { getFormatPage } from '@/server/domain/pages/resolve';
import { anon, buyer, createEdition, key, owner } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';
import { changeEditionStatus } from './index';
import { listPosSources } from './pos-only';
import { getSetupChecklist, setSetupKind, startEditionWizard } from './setup';

const enabled = !!process.env.TEST_DATABASE_URL;

async function errorOf(p: Promise<unknown>): Promise<DomainError | string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e;
    throw e;
  }
  return 'nessun errore';
}

describe.skipIf(!enabled)('edizione "Solo cassa"', () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it('copia casse e prodotti di cassa, apre la cassa dalla bozza e non vende online né compare sul sito', async () => {
    const db = getDb();
    const suffix = randomUUID().slice(0, 6);
    const [s] = await db.insert(series).values({ slug: `sagre-${suffix}`, name: `Sagre ${suffix}`, landingPath: `/sagre-${suffix}` }).returning();
    const f = await createEdition({ modules: ['departments', 'time-slots'] });
    await db.update(editions).set({ seriesId: s.id, moduleSettings: { departments: { readyScreen: true } } }).where(eq(editions.id, f.edition.id));
    const [panino] = await db.insert(products).values({ editionId: f.edition.id, kind: 'food', name: 'Panino', priceCents: 650, channels: ['pos'], department: 'Griglia' }).returning();
    const [stock] = await db.insert(quotas).values({ editionId: f.edition.id, name: 'Scorta: Panino', size: 40 }).returning();
    await db.insert(quotaProducts).values({ quotaId: stock.id, productId: panino.id });
    await saveRegister(owner, f.slug, null, { name: 'Ingresso', issuesNumbers: true, active: true, productIds: null });
    const bar = await saveRegister(owner, f.slug, null, { name: 'Bar', issuesNumbers: false, active: true, productIds: [f.drink.id] });
    await db.update(cashRegisters).set({ allowOpenAmount: true }).where(eq(cashRegisters.id, bar.id));
    // L'edizione di partenza è finita: la pagina del format non ha un'edizione in corso.
    await db.update(editions).set({ status: 'concluded' }).where(eq(editions.id, f.edition.id));

    const sources = await listPosSources(owner);
    expect(sources.find((x) => x.slug === f.slug)).toMatchObject({ seriesId: s.id, registers: 2, products: 2 });

    const slug = `cassa-${suffix}`;
    await startEditionWizard(owner, { type: 'pos', seriesId: s.id, copyFrom: f.slug, date: '2027-01-12', location: 'Piazza', title: 'Cassa del 12/01/2027', slug, year: 2027 });
    const [e] = await db.select().from(editions).where(eq(editions.slug, slug));
    expect(e).toMatchObject({ status: 'draft', seriesId: s.id, year: 2027, location: 'Piazza', enabledModules: ['departments'] });
    expect(e.moduleSettings).toMatchObject({ _setup: { kind: 'pos' }, departments: { readyScreen: true } });
    expect(await db.select().from(sessions).where(eq(sessions.editionId, e.id))).toEqual([]);

    // Solo i prodotti di cassa senza data: l'ingresso con la data e il laboratorio online restano fuori.
    const copied = await db.select().from(products).where(eq(products.editionId, e.id)).orderBy(asc(products.name));
    expect(copied.map((p) => [p.name, p.channels, p.priceCents])).toEqual([
      ['Acqua', ['pos'], 100],
      ['Panino', ['pos'], 650],
    ]);
    const [newStock] = await db.select().from(quotas).where(eq(quotas.editionId, e.id));
    expect(newStock).toMatchObject({ name: 'Scorta: Panino', size: 40, sessionId: null });
    const regs = await db.select().from(cashRegisters).where(eq(cashRegisters.editionId, e.id)).orderBy(asc(cashRegisters.sort), asc(cashRegisters.name));
    const newBar = regs.find((r) => r.name === 'Bar')!;
    expect(newBar.productIds).toEqual([copied.find((p) => p.name === 'Acqua')!.id]);
    expect(newBar.allowOpenAmount).toBe(true);

    // Pronta: data, luogo e casse con prodotti. Niente pubblicazione: dalla bozza si apre la cassa.
    const list = await getSetupChecklist(owner, slug);
    expect(list.items.map((i) => i.key)).toEqual(['dates', 'registers', 'publish']);
    expect(list.salesBlockers).toEqual([]);
    expect(((await errorOf(changeEditionStatus(owner, slug, { to: 'published' }))) as DomainError).code).toBe('CONFLICT');
    await changeEditionStatus(owner, slug, { to: 'live' });

    const { sessionId } = await openSession(owner, { registerId: regs.find((r) => r.name === 'Ingresso')!.id, openingFloatCents: 5000 });
    const sale = await sell(owner, { cashSessionId: sessionId, lines: [{ productId: copied[1].id, quantity: 2 }], method: 'cash', cashReceivedCents: 1300, idempotencyKey: key() });
    expect(sale.totalCents).toBe(1300);

    // Niente checkout pubblico, niente ordini online, e la pagina del format non la mostra.
    expect(await getCheckout(slug)).toBeNull();
    await db.update(products).set({ channels: ['pos', 'online'] }).where(eq(products.id, copied[0].id));
    const online = await errorOf(createOrder(anon, { editionId: e.id, channel: 'online', customer: buyer, lines: [{ productId: copied[0].id, quantity: 1 }], idempotencyKey: key() }));
    expect((online as DomainError).code).toBe('SALES_CLOSED');
    expect((await getFormatPage(s.landingPath!, { legacyPageLive: false }))?.edition).toBeNull();

    // "Trasforma in edizione completa": torna un'edizione normale, visibile, e le vendite restano.
    await setSetupKind(owner, slug, 'sales');
    expect(await getCheckout(slug)).not.toBeNull();
    expect((await getFormatPage(s.landingPath!, { legacyPageLive: false }))?.edition?.slug).toBe(slug);
    expect(((await errorOf(setSetupKind(owner, slug, 'pos'))) as DomainError).code).toBe('CONFLICT');
  });

  it('senza casse da copiare non si apre la cassa', async () => {
    const slug = `cassa-vuota-${randomUUID().slice(0, 6)}`;
    await startEditionWizard(owner, { type: 'pos', seriesId: null, copyFrom: null, date: '2027-02-01', location: '', title: 'Cassa vuota', slug, year: 2027 });
    const err = (await errorOf(changeEditionStatus(owner, slug, { to: 'live' }))) as DomainError;
    expect(err.code).toBe('CONFLICT');
    expect(err.message).toMatch(/^Prima di aprire la cassa completa: Date e luogo \(manca il luogo\); Casse e prodotti/);
  });
});
