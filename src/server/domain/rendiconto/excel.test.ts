import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { BANK, CASH, TAX, lineDetails, modelTotals, quadrature, type Values } from '@/lib/modello-d';

vi.mock('server-only', () => ({}));
const { modelXlsx, parseModelXlsx } = await import('./excel');
const { readFirstSheet, unzip, writeXlsx, XlsxError } = await import('./xlsx');

// Importi di prova (non di un rendiconto vero): stessi totali e quadratura di un anno tipico.
const current: Values = {
  'A.U1': 744_411,
  'A.U2': 793_554,
  'A.U5': 52_006,
  'A.E1': 88_000,
  'A.E4': 612_219,
  'A.E6': 430_000,
  'A.E8': 250_000,
  'B.E3': 227_400,
  [CASH]: 627_177,
  [BANK]: 371,
};
const previous: Values = { 'A.U1': 830_600, 'A.E6': 1_480_500, 'D.U1': 5_400, [CASH]: 610_200, [BANK]: -300 };

describe('Modello D in Excel', () => {
  it('calcola totali e quadratura come il modello', () => {
    const t = modelTotals(current);
    expect(t.totalOutCents).toBe(1_589_971);
    expect(t.totalInCents).toBe(1_607_619);
    expect(t.overallCents).toBe(17_648);
    expect(quadrature(current, 609_900).differenceCents).toBe(0);
  });

  it('esporta e reimporta gli stessi importi', () => {
    const buf = modelXlsx({ year: 2025, header: 'Associazione di prova', values: current, previous, openingCents: 609_900, approvedOn: '2026-04-27', legalRepresentative: 'Mario Rossi', treasurer: 'Anna Bianchi' });
    const back = parseModelXlsx(buf);
    for (const [k, v] of Object.entries(current)) expect(back.current[k], k).toBe(v);
    for (const [k, v] of Object.entries(previous)) expect(back.previous[k], k).toBe(v);
    expect(back.current[TAX]).toBe(0);
    expect(back.approvedOn).toBe('2026-04-27');
    expect(back.legalRepresentative).toBe('Mario Rossi');
    expect(back.treasurer).toBe('Anna Bianchi');
  });

  it('nella versione con note aggiunge il foglio del dettaglio, con la differenza delle righe scritte a mano', () => {
    const values: Values = { 'A.E1': 6_000 };
    const details = lineDetails(values, [
      { line: 'A.E1', label: 'Quote soci gennaio', date: '2026-01-15', cents: 2_000 },
      { line: 'A.E1', label: 'Quote soci marzo', cents: 3_000 },
    ]);
    expect(details).toEqual([expect.objectContaining({ key: 'A.E1', itemsCents: 5_000, differenceCents: 1_000 })]);
    const base = { year: 2026, header: 'Prova', values, previous: null, openingCents: 0, approvedOn: null, legalRepresentative: null, treasurer: null };
    const files = unzip(modelXlsx(base, details));
    expect([...files.keys()]).toContain('xl/worksheets/sheet2.xml');
    const notes = files.get('xl/worksheets/sheet2.xml')!.toString();
    expect(notes).toContain('Quote soci gennaio');
    expect(notes).toContain('15/01/2026');
    expect(notes).toContain('Differenza');
    expect(unzip(modelXlsx(base)).has('xl/worksheets/sheet2.xml')).toBe(false);
    // L'ufficiale resta leggibile dall'import anche con il foglio in più.
    expect(parseModelXlsx(modelXlsx(base, details)).current['A.E1']).toBe(6_000);
  });

  it('legge testi in linea, numeri e formule con il loro valore', () => {
    const cells = readFirstSheet(writeXlsx('Prova', [['ciao & <ok>', 3.5, { v: 7, f: 'B1*2' }]], [10, 10, 10]));
    expect(cells.get('A1')).toBe('ciao & <ok>');
    expect(cells.get('B1')).toBe(3.5);
    expect(cells.get('C1')).toBe(7);
  });

  it('rifiuta un file che non è un Modello D', () => {
    expect(() => parseModelXlsx(writeXlsx('Altro', [['niente']], [10]))).toThrow(XlsxError);
    expect(() => unzip(Buffer.from('non è uno zip'))).toThrow(XlsxError);
  });

  // Facoltativo: un Modello D vero (es. quello del 2025) fuori dal repository.
  it.skipIf(!process.env.MODELLO_D_XLSX)('legge un Modello D compilato con il modello di Banana', () => {
    const m = parseModelXlsx(readFileSync(process.env.MODELLO_D_XLSX!));
    const opening = (m.previous[CASH] ?? 0) + (m.previous[BANK] ?? 0);
    expect(m.year).toBeGreaterThan(2019);
    expect(quadrature(m.current, opening).differenceCents).toBe(0);
  });
});
