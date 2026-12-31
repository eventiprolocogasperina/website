import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { placeCode } = await import('./belfiore');

describe('codice del luogo di nascita', () => {
  it('comuni, con e senza provincia, accenti e maiuscole', () => {
    expect(placeCode('Gasperina', 'CZ', '1990-01-01')).toBe('D932');
    expect(placeCode('catanzaro', '', '1990-01-01')).toBe('C352');
    expect(placeCode('Forli', 'FC', '1990-01-01')).toBe('D704');
  });
  it('Stati esteri e luoghi sconosciuti', () => {
    expect(placeCode('Germania', 'EE', '1990-01-01')).toBe('Z112');
    expect(placeCode('Svizzera', '', '1990-01-01')).toBe('Z133');
    expect(placeCode('Paese inventato', 'CZ', '1990-01-01')).toBeNull();
  });
});
