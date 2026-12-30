// Codici sconto scritti a parole: valore, edizione, utilizzi, date, codice.
import { describe, expect, it } from 'vitest';
import { findEdition, generateCode, parseDiscountRequest, parseItalianDate } from './quick';

const editions = [
  { slug: 'zuccaland-2026', title: 'Zuccaland 2026', status: 'concluded', startsAt: new Date('2026-10-03T10:00:00Z') },
  { slug: 'zuccaland-2027', title: 'Zuccaland 2027', status: 'draft', startsAt: new Date('2027-10-02T10:00:00Z') },
  { slug: 'natale-2026', title: 'Natale a Gasperina', status: 'on_sale', startsAt: new Date('2026-12-20T10:00:00Z') },
  { slug: 'assaggia-e-passeggia-2027', title: 'Assaggia e Passeggia 2027', status: 'draft', startsAt: new Date('2027-08-10T18:00:00Z') },
];
const opts = { today: '2026-12-30', fallback: null, random: () => 0 };

describe('date in italiano', () => {
  it('numeri e mesi, senza anno la prima data da oggi in poi', () => {
    expect(parseItalianDate('31/10', '2026-12-30')).toBe('2027-10-31');
    expect(parseItalianDate('31/12', '2026-12-30')).toBe('2026-12-31');
    expect(parseItalianDate('6 gennaio', '2026-12-30')).toBe('2027-01-06');
    expect(parseItalianDate('1 dic 2027', '2026-12-30')).toBe('2027-12-01');
    expect(parseItalianDate('5/1/27', '2026-12-30')).toBe('2027-01-05');
    expect(parseItalianDate('domani', '2026-12-31')).toBe('2027-01-01');
  });
  it('rifiuta le date che non esistono', () => {
    expect(parseItalianDate('31/2', '2026-12-30')).toBeNull();
    expect(parseItalianDate('ieri', '2026-12-30')).toBeNull();
  });
});

describe('richiesta a parole', () => {
  it('percentuale, edizione più recente, utilizzi e scadenza', () => {
    expect(parseDiscountRequest('/sconto 10% zuccaland 50 usi fino al 31 ottobre', editions, opts)).toEqual({
      code: 'ZUCCALAND10-AAA',
      generated: true,
      kind: 'percent',
      value: 10,
      edition: { slug: 'zuccaland-2027', title: 'Zuccaland 2027' },
      maxUses: 50,
      validFrom: null,
      validUntil: '2027-10-31',
    });
  });
  it('codice in maiuscolo, euro, una volta sola', () => {
    const d = parseDiscountRequest('/sconto SPONSORBAR 5,50 euro assaggia una volta', editions, opts);
    expect(d).toMatchObject({ code: 'SPONSORBAR', generated: false, kind: 'fixed', value: 550, maxUses: 1, edition: { slug: 'assaggia-e-passeggia-2027' } });
  });
  it('"dal … al …" a cavallo dell’anno e "codice xyz"', () => {
    const d = parseDiscountRequest('/sconto@ProLocoBot codice befana26 20% natale dal 20/12 al 6/1', editions, { ...opts, today: '2026-12-01' });
    expect(d).toMatchObject({ code: 'BEFANA26', value: 20, edition: { slug: 'natale-2026' }, validFrom: '2026-12-20', validUntil: '2027-01-06' });
  });
  it('senza edizione usa quella di ripiego, altrimenti lo chiede', () => {
    expect(parseDiscountRequest('/sconto 15%', editions, { ...opts, fallback: editions[2] })).toMatchObject({ edition: { slug: 'natale-2026' }, maxUses: null });
    expect(parseDiscountRequest('/sconto 15%', editions, opts)).toHaveProperty('error');
  });
  it('errori chiari', () => {
    expect(parseDiscountRequest('/sconto zuccaland', editions, opts)).toEqual({ error: expect.stringContaining('quanto scontare') });
    expect(parseDiscountRequest('/sconto 150% zuccaland', editions, opts)).toHaveProperty('error');
    expect(parseDiscountRequest('/sconto 10% zuccaland dal 10/1/27 al 5/1/27', editions, opts)).toHaveProperty('error');
  });
});

describe('edizione e codice', () => {
  it('trova l’edizione da una parte del nome, senza accenti', () => {
    expect(findEdition(['per', 'Natale'], editions)?.slug).toBe('natale-2026');
    expect(findEdition(['zuccaland-2026'], editions)?.slug).toBe('zuccaland-2026');
    expect(findEdition(['ciao'], editions)).toBeNull();
  });
  it('codice inventato valido per il catalogo', () => {
    const c = generateCode({ title: 'Assaggia & Passeggia' }, 'fixed', 500);
    expect(c).toMatch(/^ASSAGGIA5-[A-Z2-9]{3}$/);
    expect(c).toMatch(/^[A-Z0-9_-]{3,30}$/);
  });
});
