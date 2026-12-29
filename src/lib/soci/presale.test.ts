import { describe, expect, it } from 'vitest';
import { inMemberPresale, presaleEndsAt } from './presale';

describe('prevendita soci', () => {
  it('vuota = spenta', () => {
    expect(presaleEndsAt('')).toBeNull();
    expect(inMemberPresale(undefined)).toBe(false);
  });
  it('usa l’ora italiana', () => {
    expect(presaleEndsAt('2027-05-10 18:00')?.toISOString()).toBe('2027-05-10T16:00:00.000Z');
    expect(presaleEndsAt('2027-01-10')?.toISOString()).toBe('2027-01-09T23:00:00.000Z');
  });
  it('prima della data è riservata, dopo è per tutti', () => {
    expect(inMemberPresale('2027-05-10 18:00', new Date('2027-05-10T15:59:00Z'))).toBe(true);
    expect(inMemberPresale('2027-05-10 18:00', new Date('2027-05-10T16:00:00Z'))).toBe(false);
  });
});
