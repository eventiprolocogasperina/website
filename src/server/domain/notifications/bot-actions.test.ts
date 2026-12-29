// Bot: /cerca, /posti e i loro bottoni (con conferma), chiusura Z, cose in sospeso.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { handleBotAction, ordersMessage, parseAction, seatsMessage } = await import('./bot-actions');
const { sessionButtons } = await import('./bot-buttons');
const { zReportMessage } = await import('./messages');
const { pendingMessage, isReminderDay } = await import('./pending');
type Deps = import('./bot-actions').BotActionsDeps;
type Ctx = import('@/server/auth/context-shared').Ctx;

const SID = '11111111-2222-3333-4444-555555555555';
const OID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const manager: Ctx = { user: { id: 'u', name: 'N', email: null }, device: null, legacy: false, grants: [{ role: 'event_manager', edition: 'zuccaland-2027' }], ip: null };
const editor: Ctx = { ...manager, grants: [{ role: 'editor', edition: null }] };

const hit = { id: OID, code: 'ZK27-AB12', editionTitle: 'Zuccaland 2027', sessionLabel: 'Sab 10', status: 'paid', channel: 'online', totalCents: 2400, createdAt: '2027-10-01T10:00:00Z', tickets: 3, checkedIn: 1 };

describe('testi e bottoni', () => {
  it('ricerca: codice, stato, ingressi e bottone per rimandare, senza dati personali', () => {
    const out = ordersMessage('rossi', [hit, { ...hit, id: SID, code: 'ZK27-CD34', status: 'expired' }], 7);
    expect(out.text).toContain('ZK27-AB12');
    expect(out.text).toContain('1/3 entrati');
    expect(out.text).toContain('altri 5');
    expect(out.keyboard?.inline_keyboard).toEqual([[{ text: '📧 Rimanda i biglietti · ZK27-AB12', callback_data: `o:rs:${OID}` }]]);
    expect(ordersMessage('x<y', [], 0).text).toContain('x&lt;y');
  });
  it('bottoni dei posti: entrano nei 64 byte di Telegram', () => {
    const row = sessionButtons({ id: SID, label: 'Sabato 10 ottobre pomeriggio', status: 'open', capacity: 100 });
    expect(row.map((b) => b.callback_data)).toEqual([`s:add:${SID}:10`, `s:add:${SID}:20`, `s:cls:${SID}`]);
    expect(row.every((b) => Buffer.byteLength(b.callback_data.replace(':add:', ':add!:')) <= 64)).toBe(true);
    expect(sessionButtons({ id: SID, label: 'X', status: 'closed', capacity: null }, false)).toEqual([{ text: '🔓 Riapri', callback_data: `s:opn:${SID}` }]);
  });
  it('lettura dei bottoni', () => {
    expect(parseAction(`s:add:${SID}:20`)).toEqual({ kind: 'seats', sessionId: SID, change: { addCapacity: 20 }, confirmed: false });
    expect(parseAction(`s:cls!:${SID}`)).toEqual({ kind: 'seats', sessionId: SID, change: { status: 'closed' }, confirmed: true });
    expect(parseAction(`o:rs!:${OID}`)).toEqual({ kind: 'resend', orderId: OID, confirmed: true });
    expect(parseAction(`s:add:${SID}:5000`)).toBeNull();
    expect(parseAction('s:add:nonuuid:10')).toBeNull();
    expect(parseAction('x')).toEqual({ kind: 'cancel' });
  });
  it('/posti: una riga per data', () => {
    const out = seatsMessage({ edition: { slug: 'z', title: 'Z' }, sessions: [{ id: SID, label: 'Sab', status: 'open', capacity: 100, used: 92 }] });
    expect(out.text).toContain('92/100 · liberi 8');
    expect(out.keyboard?.inline_keyboard).toHaveLength(1);
  });
  it('chiusura Z: incasso e avviso se i conti non tornano', () => {
    const base = { edition: 'E', registerName: 'Bar', zReportNumber: 4, expectedCashCents: 10000, countedCashCents: 10000, differenceCents: 0, totals: { sales: 12, voided: 1, netCents: 15000, complimentaryCents: 0, byMethod: [{ label: 'Contanti', count: 10, netCents: 10000 }] } };
    expect(zReportMessage(base)).toMatch(/150,00\s€[\s\S]*come atteso/);
    expect(zReportMessage({ ...base, countedCashCents: 9850, differenceCents: -150 })).toMatch(/non tornano[\s\S]*−1,50\s€/);
  });
  it('cose in sospeso e giorno del promemoria', () => {
    expect(pendingMessage({ notConcluded: [], refunds: [], openShifts: [], noCosts: [] })).toContain('Nessuna');
    const m = pendingMessage({ notConcluded: [{ title: 'Natale <26>', endedAt: new Date('2026-12-26') }], refunds: [{ status: 'requested', n: 2, oldest: null }], openShifts: [], noCosts: [{ title: 'Zuccaland' }] });
    expect(m).toContain('Natale &lt;26&gt;');
    expect(m).toContain('2 da approvare');
    expect(m).toContain('Zuccaland');
    expect(isReminderDay(new Date('2027-01-04T19:00:00Z'))).toBe(true); // lunedì
    expect(isReminderDay(new Date('2027-01-05T19:00:00Z'))).toBe(false);
  });
});

function fakeDeps(ctx: Ctx | null = manager) {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const changes: unknown[] = [];
  const resent: string[] = [];
  const deps: Deps = {
    api: { call: async (method, body) => (calls.push({ method, body }), true), download: async () => null },
    actor: async () => ctx,
    searchOrders: async () => ({ rows: [hit], total: 1 }),
    resendTickets: async (_c, id) => void resent.push(id),
    orderCode: async () => 'ZK27-AB12',
    editionSeats: async () => ({ edition: { slug: 'zuccaland-2027', title: 'Zuccaland 2027' }, sessions: [{ id: SID, label: 'Sab', status: 'open', capacity: 100, used: 95 }] }),
    sessionInfo: async () => ({ label: 'Sab', edition: 'zuccaland-2027', capacity: 100, used: 95, status: 'open' }),
    changeSession: async (_c, _id, change) => (changes.push(change), { label: 'Sab', capacity: 120, status: 'open' }),
  };
  return { deps, calls, changes, resent };
}

const tap = (data: string) => ({ callback_query: { id: 'c', from: { id: 1 }, data, message: { message_id: 5, chat: { id: -10 } } } });

describe('bot: azioni', () => {
  it('ignora quello che non è suo', async () => {
    const { deps } = fakeDeps();
    expect(await handleBotAction({ message: { message_id: 1, chat: { id: 1 }, text: '/oggi' } }, deps)).toBe(false);
    expect(await handleBotAction({ callback_query: { id: 'c', from: { id: 1 }, data: 'notizia:pubblica' } }, deps)).toBe(false);
  });
  it('/cerca da chi non è collegato: nessun dato, solo il suo ID', async () => {
    const { deps, calls } = fakeDeps(null);
    await handleBotAction({ message: { message_id: 1, chat: { id: 1 }, from: { id: 77 }, text: '/cerca rossi' } }, deps);
    expect(String(calls[0].body.text)).toContain('<code>77</code>');
    expect(String(calls[0].body.text)).not.toContain('ZK27');
  });
  it('/cerca da chi non vede gli ordini', async () => {
    const { deps, calls } = fakeDeps(editor);
    await handleBotAction({ message: { message_id: 1, chat: { id: 1 }, from: { id: 1 }, text: '/cerca rossi' } }, deps);
    expect(String(calls[0].body.text)).toContain('permesso');
  });
  it('rimanda i biglietti solo dopo la conferma', async () => {
    const { deps, calls, resent } = fakeDeps();
    await handleBotAction(tap(`o:rs:${OID}`), deps);
    expect(resent).toEqual([]);
    expect(JSON.stringify(calls[0].body.reply_markup)).toContain(`o:rs!:${OID}`);
    await handleBotAction(tap(`o:rs!:${OID}`), deps);
    expect(resent).toEqual([OID]);
  });
  it('+20 posti: conferma, poi cambio; Annulla non cambia nulla', async () => {
    const { deps, calls, changes } = fakeDeps();
    await handleBotAction(tap(`s:add:${SID}:20`), deps);
    expect(String(calls[0].body.text)).toContain('da 100 a 120');
    expect(JSON.stringify(calls[0].body.reply_markup)).toContain(`s:add!:${SID}:20`);
    await handleBotAction(tap('x'), deps);
    expect(changes).toEqual([]);
    await handleBotAction(tap(`s:add!:${SID}:20`), deps);
    expect(changes).toEqual([{ addCapacity: 20 }]);
    expect(String(calls.at(-2)?.body.text)).toContain('ora 120 posti');
  });
  it('i posti li cambia solo chi può modificare il catalogo di quell’edizione', async () => {
    const { deps, calls, changes } = fakeDeps(editor);
    await handleBotAction(tap(`s:cls!:${SID}`), deps);
    expect(changes).toEqual([]);
    expect(calls[0].method).toBe('answerCallbackQuery');
  });
});
