import { describe, expect, it } from 'vitest';
import { romeDateTime } from '@/lib/dates';
import { admittedLongEnough, assemblyQuorum, boardQuorum, convocationDeadline, deadlineState, yearlyObligations } from './statuto';

describe('convocationDeadline', () => {
  it('assemblea: 10 giorni liberi (art. 7.4)', () => {
    const d = convocationDeadline('assembly', romeDateTime('2027-04-30', '18:00'));
    expect(d.sendBy).toBe('2027-04-19');
    expect(d.article).toBe('art. 7.4');
    expect(d.alsoTo.length).toBe(1);
    expect(d.mustContain).toContain('data e ora della seconda convocazione');
  });
  it('consiglio: 5 giorni liberi, urgenza 24 ore (art. 8.9)', () => {
    expect(convocationDeadline('board', romeDateTime('2027-01-15', '21:00')).sendBy).toBe('2027-01-09');
    const u = convocationDeadline('board', romeDateTime('2027-01-15', '21:00'), { urgent: true });
    expect(u.sendByInstant).toBe(romeDateTime('2027-01-14', '21:00').toISOString());
  });
  it('stato della scadenza', () => {
    const d = convocationDeadline('board', romeDateTime('2027-01-15', '21:00'));
    expect(deadlineState(d, romeDateTime('2027-01-01', '10:00'), null)).toBe('ok');
    expect(deadlineState(d, romeDateTime('2027-01-05', '10:00'), null)).toBe('soon');
    expect(deadlineState(d, romeDateTime('2027-01-09', '10:00'), null)).toBe('today');
    expect(deadlineState(d, romeDateTime('2027-01-10', '10:00'), null)).toBe('late');
    expect(deadlineState(d, new Date(), romeDateTime('2027-01-09', '23:00'))).toBe('sent_ok');
    expect(deadlineState(d, new Date(), romeDateTime('2027-01-10', '08:00'))).toBe('sent_late');
  });
});

describe('quorum e diritto di voto', () => {
  it('assemblea ordinaria, statuto e scioglimento', () => {
    expect(assemblyQuorum(40)).toMatchObject({ firstCall: 21, secondCall: 1 });
    expect(assemblyQuorum(40, 'statute')).toMatchObject({ firstCall: 27, secondCall: 21 });
    expect(assemblyQuorum(40, 'dissolution', 50).firstCall).toBe(38);
    expect(boardQuorum()).toBe(5);
  });
  it('iscritto da almeno 3 mesi (art. 7.1)', () => {
    expect(admittedLongEnough(new Date('2027-01-10T10:00:00Z'), new Date('2027-04-10T12:00:00Z'))).toBe(true);
    expect(admittedLongEnough(new Date('2027-01-11T10:00:00Z'), new Date('2027-04-10T12:00:00Z'))).toBe(false);
  });
});

describe('yearlyObligations', () => {
  it('bilancio entro il 30 aprile, deposito RUNTS, 4 consigli', () => {
    const o = yearlyObligations(2027, { boardMeetings: 1 });
    const by = Object.fromEntries(o.map((x) => [x.key, x]));
    expect(by['assembly-budget'].due).toBe('2027-04-30');
    expect(by['assembly-notice'].due).toBe('2027-04-19');
    expect(by['runts-deposit'].source).toBe('legge');
    expect(by['board-four'].done).toBe(false);
    expect(by.elections).toBeUndefined();
  });
  it('elezioni un mese prima della scadenza del mandato (art. 9.4)', () => {
    const o = yearlyObligations(2027, { boardMeetings: 4, boardElectedOn: '2023-05-20' });
    expect(o.find((x) => x.key === 'elections')?.due).toBe('2027-04-20');
  });
});
