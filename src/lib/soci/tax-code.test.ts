import { describe, expect, it } from 'vitest';
import { checkChar, computeTaxCode, nameCode, surnameCode } from './tax-code';

describe('codice fiscale', () => {
  it('esempi noti', () => {
    // Mario Rossi, nato a Roma (H501) il 1/1/1980: RSSMRA80A01H501U.
    expect(computeTaxCode({ firstName: 'Mario', lastName: 'Rossi', birthDate: '1980-01-01', sex: 'M', placeCode: 'H501' })).toBe('RSSMRA80A01H501U');
    // Femmina: giorno + 40.
    expect(computeTaxCode({ firstName: 'Maria', lastName: 'Rossi', birthDate: '1980-01-01', sex: 'F', placeCode: 'H501' })).toBe('RSSMRA80A41H501Y');
  });
  it('nomi corti, accenti e apostrofi', () => {
    expect(surnameCode('Fo')).toBe('FOX');
    expect(surnameCode("D'Àmico")).toBe('DMC');
    expect(nameCode('Gianfranco')).toBe('GFR');
    expect(nameCode('Niccolò')).toBe('NCL');
    expect(nameCode('Ugo')).toBe('GUO');
  });
  it('carattere di controllo e dati mancanti', () => {
    expect(checkChar('RSSMRA80A01H501')).toBe('U');
    expect(computeTaxCode({ firstName: 'Mario', lastName: '', birthDate: '1980-01-01', sex: 'M', placeCode: 'H501' })).toBeNull();
    expect(computeTaxCode({ firstName: 'Mario', lastName: 'Rossi', birthDate: '1980-13-01', sex: 'M', placeCode: 'H501' })).toBeNull();
  });
});
