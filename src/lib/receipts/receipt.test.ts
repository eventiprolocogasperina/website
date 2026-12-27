import { describe, expect, it } from 'vitest';
import { formatReceiptNumber, isNumericTaxCode, isPersonalTaxCode, isReceiptEligible, receiptPlainText, recipientDisplayName, recipientErrors, romeYear, splitFullName, stampLine, type ReceiptView } from './receipt';

describe('ricevute dei contributi', () => {
  it('numero con anno e quattro cifre, senza tagliare i numeri grandi', () => {
    expect(formatReceiptNumber(2026, 42)).toBe('2026/0042');
    expect(formatReceiptNumber(2027, 12345)).toBe('2027/12345');
  });

  it('anno nel fuso di Roma: la notte di San Silvestro conta già per l’anno nuovo', () => {
    expect(romeYear(new Date('2026-12-31T22:30:00Z'))).toBe(2026);
    expect(romeYear(new Date('2026-12-31T23:30:00Z'))).toBe(2027);
  });

  it('bollo solo sopra 77,47 € e solo se c’è il testo', () => {
    expect(stampLine(7747, 'Bollo')).toBeNull();
    expect(stampLine(7748, 'Bollo')).toBe('Bollo');
    expect(stampLine(50000, '  ')).toBeNull();
  });

  it('ricevuta solo per ordini pagati con un importo in denaro', () => {
    const paid = { status: 'paid', paidAt: new Date(), totalCents: 1000 };
    expect(isReceiptEligible(paid, ['cash'])).toBe(true);
    expect(isReceiptEligible({ ...paid, status: 'refunded' }, ['nexi'])).toBe(true);
    expect(isReceiptEligible(paid, ['complimentary'])).toBe(false);
    expect(isReceiptEligible({ ...paid, totalCents: 0 }, ['cash'])).toBe(false);
    expect(isReceiptEligible({ ...paid, status: 'pending', paidAt: null }, [])).toBe(false);
    expect(isReceiptEligible({ ...paid, status: 'cancelled' }, ['cash'])).toBe(false);
  });

  it('testo semplice con intestazione, righe, totale e dicitura', () => {
    const r: ReceiptView = {
      number: '2026/0001',
      issuedOn: 'domenica 27 dicembre 2026',
      issuer: { name: 'Pro Loco Gasperina APS', taxCode: '99330790793', vatNumber: '', address: 'Gasperina (CZ)', email: '' },
      title: 'Ricevuta di contributo',
      orderCode: 'ZC26-7F3K',
      editionTitle: 'Zuccaland 2026',
      recipient: { name: 'Mario Rossi', taxCodeLabel: 'C.F. RSSMRA80A01H501U', address: null, email: 'mario@example.com' },
      lines: [{ name: 'Ingresso', quantity: 2, unitLabel: '5,00 €', totalLabel: '10,00 €' }],
      discountLabel: null,
      totalLabel: '10,00 €',
      methods: 'Contanti',
      refundNote: null,
      legalText: 'Art. 86',
      stampText: null,
    };
    const text = receiptPlainText(r);
    expect(text).toContain('C.F. 99330790793');
    expect(text).not.toContain('P.IVA');
    expect(text).toContain('Ricevuto da: Mario Rossi · C.F. RSSMRA80A01H501U');
    expect(text).toContain('Ricevuta di contributo n. 2026/0001');
    expect(text).toContain('2 × Ingresso: 10,00 €');
    expect(text).toContain('Totale: 10,00 € (Contanti)');
    expect(text).not.toMatch(/\n\n\n/);
  });
});

describe('destinatario della ricevuta', () => {
  const person = { kind: 'person' as const, firstName: 'Mario', lastName: 'Rossi', company: '', taxCode: 'RSSMRA80A01H501U', email: 'mario@example.com', address: '' };

  it('codice fiscale di persona con il carattere di controllo e le omocodie', () => {
    expect(isPersonalTaxCode('RSSMRA80A01H501U')).toBe(true);
    expect(isPersonalTaxCode('rssmra80a01h501u')).toBe(true);
    expect(isPersonalTaxCode('RSSMRA80A01H501X')).toBe(false);
    expect(isPersonalTaxCode('RSSMRA80A01H50MM')).toBe(true);
    expect(isPersonalTaxCode('RSSMRA80A01H50')).toBe(false);
  });

  it('codice fiscale numerico e partita IVA con la cifra di controllo', () => {
    expect(isNumericTaxCode('99330790793')).toBe(true);
    expect(isNumericTaxCode('03923590792')).toBe(true);
    expect(isNumericTaxCode('03923590793')).toBe(false);
    expect(isNumericTaxCode('1234567890')).toBe(false);
  });

  it('persona: nome, cognome, codice fiscale ed email obbligatori', () => {
    expect(recipientErrors(person)).toEqual({});
    expect(Object.keys(recipientErrors({ ...person, firstName: '', taxCode: '99330790793', email: 'x' })).sort()).toEqual(['email', 'firstName', 'taxCode']);
  });

  it('ente: denominazione e codice fiscale o partita IVA; nome e cognome non servono', () => {
    const entity = { ...person, kind: 'entity' as const, firstName: '', lastName: '', company: 'Comune di Gasperina', taxCode: '03923590792' };
    expect(recipientErrors(entity)).toEqual({});
    expect(recipientErrors({ ...entity, company: '' })).toHaveProperty('company');
    expect(recipientDisplayName(entity)).toBe('Comune di Gasperina');
  });

  it('nome completo diviso in nome e cognome per precompilare', () => {
    expect(splitFullName('Maria Rosa Bianchi')).toEqual({ firstName: 'Maria Rosa', lastName: 'Bianchi' });
    expect(splitFullName('Mario')).toEqual({ firstName: 'Mario', lastName: '' });
    expect(splitFullName(null)).toEqual({ firstName: '', lastName: '' });
  });
});
