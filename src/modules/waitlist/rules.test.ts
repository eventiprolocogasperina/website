import { describe, expect, it } from 'vitest';
import { waitlistSessions } from './rules';

const now = new Date('2027-10-01T10:00:00Z');
const day = (id: string, startsAt: string, status: string) => ({ id, label: id, startsAt, status });
const future = '2027-10-10T09:00:00Z';
const past = '2027-09-20T09:00:00Z';

describe('waitlistSessions', () => {
  it('resta chiusa se l’edizione non vende né è esaurita', () => {
    for (const s of ['draft', 'published', 'concluded', 'archived', 'suspended']) expect(waitlistSessions(s, [day('a', future, 'sold_out')], [], now)).toBeNull();
  });

  it('in vendita apre solo le date esaurite e future', () => {
    const sessions = [day('a', future, 'open'), day('b', future, 'sold_out'), day('c', past, 'sold_out')];
    expect(waitlistSessions('on_sale', sessions, [], now)).toEqual([{ id: 'b', label: 'b' }]);
  });

  it('in vendita senza date esaurite resta chiusa', () => {
    expect(waitlistSessions('live', [day('a', future, 'open')], [{ kind: 'ticket', requiresSession: true, remaining: { a: 10 } }], now)).toBeNull();
  });

  it('edizione esaurita: tutte le date future tranne annullate e rinviate', () => {
    const sessions = [day('a', future, 'open'), day('b', future, 'sold_out'), day('c', future, 'postponed'), day('d', past, 'open')];
    expect(waitlistSessions('sold_out', sessions, [], now)?.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('senza date: si apre quando i biglietti d’ingresso sono finiti', () => {
    const gone = [{ kind: 'ticket', requiresSession: false, remaining: { '': 0 } }, { kind: 'addon', requiresSession: false, remaining: { '': 5 } }];
    expect(waitlistSessions('on_sale', [], gone, now)).toEqual([]);
    expect(waitlistSessions('on_sale', [], [{ kind: 'ticket', requiresSession: false, remaining: { '': 1 } }], now)).toBeNull();
    expect(waitlistSessions('on_sale', [], [{ kind: 'ticket', requiresSession: false, remaining: { '': null } }], now)).toBeNull();
  });
});
