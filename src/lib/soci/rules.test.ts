import { describe, expect, it } from 'vitest';
import { feeAmounts, feeYearFor, inGoodStanding, isFeeCode, isPersonalTaxCode, memberDiscountCode } from './rules';

describe('regole dei soci', () => {
  it('dal 1° dicembre (ora di Roma) la quota è dell’anno dopo', () => {
    expect(feeYearFor(new Date('2026-11-30T22:59:00Z'))).toBe(2026);
    expect(feeYearFor(new Date('2026-11-30T23:00:00Z'))).toBe(2027);
    expect(feeYearFor(new Date('2027-01-10T10:00:00Z'))).toBe(2027);
  });

  it('calcola la quota: il contributo extra solo per il sostenitore, in centesimi interi', () => {
    expect(feeAmounts('ordinario', 15)).toEqual({ baseCents: 2000, extraCents: 0, totalCents: 2000 });
    expect(feeAmounts('sostenitore', 10.5)).toEqual({ baseCents: 2000, extraCents: 1050, totalCents: 3050 });
    expect(feeAmounts('sostenitore', null).totalCents).toBe(2000);
  });

  it('distingue i codici delle quote da quelli degli ordini', () => {
    expect(isFeeCode('SOC27-7F3K')).toBe(true);
    expect(isFeeCode('SOC277F3K')).toBe(true);
    expect(isFeeCode('SO27-7F3K')).toBe(false);
    expect(isFeeCode('ZC26-7F3K')).toBe(false);
  });

  it('codice personale e regola della quota pagata', () => {
    expect(memberDiscountCode(42, 'ZC27')).toBe('SOCIO-0042-ZC27');
    expect(inGoodStanding('admitted', [2026, 2027], 2027)).toBe(true);
    expect(inGoodStanding('admitted', [2026], 2027)).toBe(false);
    expect(inGoodStanding('applied', [2027], 2027)).toBe(false);
  });

  it('controlla il codice fiscale', () => {
    expect(isPersonalTaxCode('RSSMRA85T10A562S')).toBe(true);
    expect(isPersonalTaxCode('RSSMRA85T10A562')).toBe(false);
  });
});
