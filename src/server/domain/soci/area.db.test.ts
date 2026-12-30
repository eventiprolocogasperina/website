// Area soci, seconda parte, su un Postgres vero: accesso con codice e sessione, famiglia, tutte le
// ricevute e storico, bacheca con risposte all'assemblea, volontariato, preferenze, prevendita soci, wallet.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { associationMembers, editions } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';
import { deliverEmail } from '@/server/email/send';
import { anon, createEdition, key, owner, roleOn, type Fixture } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';

process.env.AUTH_SECRET ??= 'segreto-di-test';

const soci = await import('./index');
const area = await import('./area');
const board = await import('./board');
const { createOrder } = await import('@/server/domain/orders');

const enabled = !!process.env.TEST_DATABASE_URL;

async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    if ((e as { name?: string }).name === 'ZodError') return 'ZOD';
    throw e;
  }
  return 'nessun errore';
}

const letters = () => Array.from({ length: 6 }, () => 'BCDFGHLMNPRSTVZ'[Math.floor(Math.random() * 15)]).join('');
const ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];
/** Codice fiscale finto ma con il carattere di controllo giusto. */
const taxCode = () => {
  const base = `${letters()}85C02C352`;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    const n = /[0-9]/.test(base[i]) ? Number(base[i]) : base.charCodeAt(i) - 65;
    sum += i % 2 === 0 ? ODD[n] : n;
  }
  return base + String.fromCharCode(65 + (sum % 26));
};
const person = (email: string, firstName: string) => ({
  firstName,
  lastName: 'Verdi',
  birthPlace: 'Catanzaro',
  birthDate: '1985-03-02',
  taxCode: taxCode(),
  city: 'Gasperina',
  address: 'Via Roma',
  phone: '+39 333 1112223',
  email,
  memberType: 'ordinario' as const,
  statute: true as const,
  privacy: true as const,
  admitted: true,
});
const tokenOf = async (id: string) => (await getDb().select().from(associationMembers).where(eq(associationMembers.id, id)))[0].accessToken;
const lastCode = () => {
  const calls = (deliverEmail as unknown as { mock: { calls: unknown[][] } }).mock.calls;
  const text = JSON.stringify(calls.at(-1));
  return /(\d{6}) è il tuo codice/.exec(text)?.[1] ?? null;
};

describe.skipIf(!enabled)('area soci: seconda parte', () => {
  let f: Fixture;
  let mario: { id: string };
  let lucia: { id: string };
  const email = `famiglia-${Date.now()}@example.com`;
  beforeAll(async () => {
    f = await createEdition();
    await getDb().update(editions).set({ startsAt: new Date(Date.now() + 30 * 86_400_000) }).where(eq(editions.id, f.edition.id));
    mario = await soci.addMemberManually(owner, person(email, 'Mario'));
    lucia = await soci.addMemberManually(owner, person(email, 'Lucia'));
    await soci.recordFeePayment(owner, { memberId: mario.id, year: 2026, method: 'cash' });
  });
  afterAll(async () => {
    await closeTestDb();
  });

  it('codice di 6 cifre: giusto una volta, sbagliato al massimo 5 volte; la sessione vale 30 giorni', async () => {
    await area.requestLoginCode('nessuno@example.com');
    const before = (deliverEmail as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    await area.requestLoginCode('nessuno@example.com');
    expect((deliverEmail as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(before);

    await area.requestLoginCode(email.toUpperCase());
    const code = lastCode();
    expect(code).toMatch(/^\d{6}$/);
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await area.verifyLoginCode(email, wrong)).toBeNull();
    const session = await area.verifyLoginCode(email, code!);
    expect(session).toBeTruthy();
    expect(await area.verifyLoginCode(email, code!)).toBeNull();
    expect(area.readSession(session!)).toBe(email);
    expect(area.readSession(session!, new Date(Date.now() + 31 * 86_400_000))).toBeNull();
    expect(area.readSession(session!.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')))).toBeNull();

    await area.requestLoginCode(email);
    const next = lastCode()!;
    const bad = next === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await area.verifyLoginCode(email, bad);
    expect(await area.verifyLoginCode(email, next)).toBeNull();

    const family = await area.familyByEmail(email);
    expect(family.map((x) => x.firstName).sort()).toEqual(['Lucia', 'Mario']);
  });

  it('ricevute di quote e acquisti per anno, storico, preferenze', async () => {
    const order = await createOrder(owner, {
      editionId: f.edition.id,
      channel: 'admin',
      sessionId: f.day2.id,
      lines: [{ productId: f.ticket.id, quantity: 2 }],
      customer: { name: 'Mario Verdi', email, phone: null, marketingConsent: false },
      payNow: 'cash',
      idempotencyKey: key(),
    });
    const token = await tokenOf(mario.id);
    const x = await area.getMemberExtras(token);
    expect(x.family).toHaveLength(2);
    const items = x.receipts.flatMap((y) => y.items);
    expect(items.some((i) => i.kind === 'fee')).toBe(true);
    expect(items.some((i) => i.kind === 'order' && i.id === order.id)).toBe(true);
    expect(x.history.years).toEqual([2026]);
    const pdf = await area.orderReceiptForMember(token, order.id);
    expect(pdf && 'fileName' in pdf && pdf.fileName).toMatch(/\.pdf$/);
    // Un ordine di un'altra email non si apre.
    const other = await soci.addMemberManually(owner, person(`altro-${Date.now()}@example.com`, 'Altro'));
    expect(await area.orderReceiptForMember(await tokenOf(other.id), order.id)).toBeNull();

    await area.updatePrefs(token, { notifyEmail: false, notifyWhatsapp: true });
    expect((await area.getMemberExtras(token)).prefs).toEqual({ notifyEmail: false, notifyWhatsapp: true });
    await area.updatePrefs(token, { notifyEmail: true, notifyWhatsapp: false });
  });

  it('bacheca: solo con il permesso, risposte all’assemblea con delega, documento solo ai soci', async () => {
    expect(await errorCode(board.saveBoardPost(roleOn('cashier', null), { kind: 'notice', title: 'Ciao a tutti', publish: true }, null))).toBe('FORBIDDEN');
    const meetingAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const post = await board.saveBoardPost(owner, { kind: 'meeting', title: 'Assemblea ordinaria', body: 'Bilancio', meetingAt, location: 'Sala consiliare', publish: true }, { name: 'convocazione.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 prova') });
    const draft = await board.saveBoardPost(owner, { kind: 'notice', title: 'Bozza segreta', publish: false }, null);
    const token = await tokenOf(mario.id);
    const x = await area.getMemberExtras(token);
    expect(x.board.map((b) => b.title)).toContain('Assemblea ordinaria');
    expect(x.board.map((b) => b.title)).not.toContain('Bozza segreta');
    expect((await area.boardFileForMember(token, post.id))?.name).toBe('convocazione.pdf');
    expect(await area.boardFileForMember(token, draft.id)).toBeNull();

    expect(await errorCode(area.replyToMeeting(token, { postId: post.id, reply: 'delegate' }))).toBe('ZOD');
    // Art. 7.1: appena iscritto non vota né delega; dopo 3 mesi e con la quota dell'anno dell'assemblea sì.
    expect(x.board.find((b) => b.id === post.id)?.vote?.canVote).toBe(false);
    expect(await errorCode(area.replyToMeeting(token, { postId: post.id, reply: 'delegate', delegateTo: 'Lucia Verdi' }))).toBe('CONFLICT');
    await getDb().update(associationMembers).set({ admittedAt: new Date(Date.now() - 365 * 86_400_000) }).where(eq(associationMembers.id, mario.id));
    const year = Number(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Rome', year: 'numeric' }).format(new Date(meetingAt)));
    if (year !== 2026) await soci.recordFeePayment(owner, { memberId: mario.id, year, method: 'cash' });
    expect((await area.getMemberExtras(token)).board.find((b) => b.id === post.id)?.vote).toEqual({ canVote: true, reason: null });
    expect(await errorCode(area.replyToMeeting(token, { postId: post.id, reply: 'delegate', delegateTo: 'Mario Verdi' }))).toBe('VALIDATION');
    expect(await errorCode(area.replyToMeeting(token, { postId: post.id, reply: 'delegate', delegateTo: 'Uno Sconosciuto' }))).toBe('VALIDATION');
    await area.replyToMeeting(token, { postId: post.id, reply: 'delegate', delegateTo: 'verdi lucia' });
    const pdf = await area.delegaForMember(token, post.id);
    expect(pdf?.pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(await area.delegaForMember(await tokenOf(lucia.id), post.id)).not.toBeNull();
    expect(await area.delegaForMember(token, draft.id)).toBeNull();
    await area.replyToMeeting(await tokenOf(lucia.id), { postId: post.id, reply: 'present' });
    const rows = await board.listBoard(owner);
    // Mario vota con la delega; Lucia è appena iscritta: presente ma senza voto.
    expect(rows.find((r) => r.id === post.id)?.replies).toMatchObject({ present: 1, delegate: 1, absent: 0, votes: 1 });
    expect(await errorCode(area.replyToMeeting(token, { postId: draft.id, reply: 'present' }))).toBe('NOT_FOUND');
    expect((await board.notifyMembersOfPost(owner, post.id)).sent).toBeGreaterThanOrEqual(2);
    await board.deleteBoardPost(owner, draft.id);
  });

  it('volontariato per le edizioni in arrivo, con date della stessa edizione', async () => {
    const token = await tokenOf(mario.id);
    const x = await area.getMemberExtras(token);
    expect(x.volunteer.some((v) => v.editionId === f.edition.id)).toBe(true);
    expect(await errorCode(area.saveVolunteer(token, { editionId: f.edition.id, available: true, sessionIds: [mario.id] }))).toBe('VALIDATION');
    await area.saveVolunteer(token, { editionId: f.edition.id, available: true, sessionIds: [f.day2.id], tasks: ['Cassa'], note: 'Solo la sera' });
    const list = await board.listVolunteers(owner);
    expect(list.find((e) => e.editionId === f.edition.id)?.people[0]).toMatchObject({ days: ['Dom 25 ott'], tasks: ['Cassa'], note: 'Solo la sera' });
    await area.saveVolunteer(token, { editionId: f.edition.id, available: false });
    expect((await board.listVolunteers(owner)).find((e) => e.editionId === f.edition.id)).toBeUndefined();
  });

  it('prevendita soci: online solo chi è in regola con la quota, poi per tutti', async () => {
    const until = new Date(Date.now() + 2 * 86_400_000);
    const p = (n: number) => String(n).padStart(2, '0');
    const rome = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(until);
    await getDb()
      .update(editions)
      .set({ moduleSettings: { 'member-presale': { publicFrom: `${rome} ${p(12)}:00` } } })
      .where(eq(editions.id, f.edition.id));
    const now = new Date('2026-12-29T12:00:00Z');
    const order = (who: string, at = now) =>
      createOrder(
        anon,
        { editionId: f.edition.id, channel: 'online', sessionId: f.day2.id, lines: [{ productId: f.ticket.id, quantity: 1 }], customer: { name: 'Mario Verdi', email: who, phone: null, marketingConsent: false }, idempotencyKey: key() },
        { now: at },
      );
    expect(await errorCode(order('estraneo@example.com'))).toBe('SALES_CLOSED');
    // Lucia è ammessa ma senza quota dell'anno.
    expect(await errorCode(order(email.replace('famiglia', 'nessuna')))).toBe('SALES_CLOSED');
    expect((await order(email)).id).toBeTruthy();
    expect((await order('estraneo@example.com', new Date(until.getTime() + 86_400_000))).id).toBeTruthy();
    expect(await area.memberPresaleUntil(f.edition.id, now)).toBeInstanceOf(Date);
    await getDb().update(editions).set({ moduleSettings: {} }).where(eq(editions.id, f.edition.id));
  });

  it('tessera per i wallet: solo soci ammessi con numero, senza "Socio N."', async () => {
    const card = await area.walletCardFor(await tokenOf(mario.id), 'https://example.org');
    expect(card).toMatchObject({ name: 'Mario Verdi', typeLabel: 'Socio ordinario', validLabel: expect.stringMatching(/^31\/12\/202[67]$/) });
    expect(card!.numberLabel).toMatch(/^\d{4,}$/);
    expect(card!.verifyUrl).toMatch(/^https:\/\/example\.org\/soci\/tessera\//);
    const { googleSaveUrl } = await import('@/server/integrations/wallet/google');
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.GOOGLE_WALLET_ISSUER_ID = '3388000000000000000';
    process.env.GOOGLE_WALLET_SA_EMAIL = 'wallet@progetto.iam.gserviceaccount.com';
    process.env.GOOGLE_WALLET_SA_KEY = Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64');
    const url = googleSaveUrl(card!, 'https://example.org');
    expect(url).toMatch(/^https:\/\/pay\.google\.com\/gp\/v\/save\/[\w-]+\.[\w-]+\.[\w-]+$/);
    const payload = JSON.parse(Buffer.from(url.split('/').at(-1)!.split('.')[1], 'base64url').toString());
    expect(payload.payload.genericObjects[0].cardTitle.defaultValue.value).toBe('Pro Loco Gasperina APS');
  });
});
