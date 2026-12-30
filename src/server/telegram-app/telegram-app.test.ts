import { describe, expect, it, vi } from 'vitest';
import type { EditionSummary } from '@/server/domain/editions/types';

vi.mock('server-only', () => ({}));

const { handleAppCommand } = await import('./bot-command');
const { isEventDay, pickEvent } = await import('./data');

const ed = (slug: string, status: EditionSummary['status'], startsOn: string | null, endsOn: string | null = null) => ({ slug, status, startsOn, endsOn }) as EditionSummary;

describe('Mini App: edizione di Oggi', () => {
  it('modalità evento nei giorni dell’edizione o con lo stato "in corso"', () => {
    expect(isEventDay(ed('a', 'on_sale', '2027-01-05', '2027-01-06'), '2027-01-06')).toBe(true);
    expect(isEventDay(ed('a', 'on_sale', '2027-01-05'), '2027-01-06')).toBe(false);
    expect(isEventDay(ed('a', 'live', null), '2027-01-06')).toBe(true);
  });

  it('prima quella di oggi, poi la più vicina in vendita, mai le concluse', () => {
    const list = [ed('dopo', 'on_sale', '2027-03-01'), ed('prima', 'on_sale', '2027-02-01'), ed('oggi', 'published', '2027-01-06'), ed('finita', 'concluded', '2027-01-06')];
    expect(pickEvent(list, '2027-01-06')?.slug).toBe('oggi');
    expect(pickEvent(list, '2027-01-10')?.slug).toBe('prima');
    expect(pickEvent([ed('finita', 'concluded', '2027-01-06')], '2027-01-06')).toBeNull();
  });
});

describe('comando /app', () => {
  const api = () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    return { calls, call: async (m: string, b: Record<string, unknown>) => (calls.push([m, b]), null), download: async () => null };
  };

  it('in chat privata manda il bottone che apre /tg', async () => {
    const a = api();
    expect(await handleAppCommand({ message: { message_id: 1, chat: { id: 5, type: 'private' }, text: '/app' } }, a, 'https://example.org/')).toBe(true);
    expect(JSON.stringify(a.calls[0][1].reply_markup)).toContain('"web_app":{"url":"https://example.org/tg"}');
  });

  it('in un gruppo spiega dove trovarla, e ignora gli altri comandi', async () => {
    const a = api();
    await handleAppCommand({ message: { message_id: 1, chat: { id: -5, type: 'group' }, text: '/app@ProLocoBot' } }, a, 'https://example.org');
    expect(a.calls[0][1].reply_markup).toBeUndefined();
    expect(await handleAppCommand({ message: { message_id: 1, chat: { id: 5 }, text: '/oggi' } }, a)).toBe(false);
  });
});

describe('Mini App: In vendita', async () => {
  const { lastDays, weekOf } = await import('./sales');
  it('14 giorni fino a oggi (Roma), dal più vecchio', () => {
    const days = lastDays(new Date('2027-01-06T23:30:00Z'));
    expect(days).toHaveLength(14);
    expect(days[13]).toBe('2027-01-07');
    expect(days[0]).toBe('2026-12-25');
  });
  it('confronta gli ultimi 7 giorni con i 7 prima', () => {
    expect(weekOf([1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2])).toEqual({ tickets: 14, previous: 7 });
  });
});
