// Lista d'attesa su un Postgres vero (npm run test:db): apertura, iscrizione, doppia iscrizione,
// elenco con posizioni, stati e permessi. Nessuna email in nessun caso.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, editions, emailLog, sessions, waitlistEntries } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';
import { anon, createEdition, owner, roleOn, type Fixture } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';

const { joinWaitlist, listWaitlist, updateWaitlistEntry } = await import('./server');
const { getCheckout } = await import('@/server/domain/checkout');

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

const person = { name: 'Anna Bianchi', email: 'Anna@Example.com', phone: '+39 333 7654321', people: 3, consent: true as const };

describe.skipIf(!enabled)('lista d’attesa', () => {
  let f: Fixture;

  beforeAll(async () => {
    f = await createEdition({ status: 'sold_out' });
    await getDb().update(sessions).set({ startsAt: sql`${sessions.startsAt} + interval '5 years'` }).where(eq(sessions.editionId, f.edition.id));
  });
  afterAll(async () => {
    await closeTestDb();
  });

  it('si apre sull’edizione esaurita con tutte le date future', async () => {
    const v = (await getCheckout(f.slug))!;
    expect(v.waitlist?.sessions.map((s) => s.id).sort()).toEqual([f.day1.id, f.day2.id].sort());
    const selling = await createEdition();
    await getDb().update(sessions).set({ startsAt: sql`${sessions.startsAt} + interval '5 years'` }).where(eq(sessions.editionId, selling.edition.id));
    expect((await getCheckout(selling.slug))!.waitlist).toBeNull();
    const off = await createEdition({ status: 'sold_out', modules: ['time-slots'] });
    expect((await getCheckout(off.slug))!.waitlist).toBeNull();
    expect(await errorCode(joinWaitlist({ ...person, edition: off.slug }))).toBe('VALIDATION');
  });

  it('iscrive, e una seconda iscrizione aggiorna la stessa riga', async () => {
    const emailsBefore = (await getDb().select().from(emailLog)).length;
    await joinWaitlist({ ...person, edition: f.slug, sessionId: f.day1.id });
    await joinWaitlist({ ...person, email: 'anna@example.com', people: 4, edition: f.slug, sessionId: f.day1.id });
    await joinWaitlist({ ...person, name: 'Luca Verdi', email: 'luca@example.com', people: 2, edition: f.slug, sessionId: f.day1.id, message: 'due bambini' });
    await joinWaitlist({ ...person, name: 'Sara Neri', email: 'sara@example.com', people: 1, edition: f.slug, sessionId: null });
    const rows = await getDb().select().from(waitlistEntries).where(eq(waitlistEntries.editionId, f.edition.id));
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.email === 'anna@example.com')).toMatchObject({ people: 4, status: 'waiting' });
    expect(await getDb().select().from(emailLog)).toHaveLength(emailsBefore);
  });

  it('rifiuta dati non validi, troppe persone e date non esaurite', async () => {
    expect(await errorCode(joinWaitlist({ ...person, edition: f.slug, phone: 'abc' }))).toBe('ZOD');
    expect(await errorCode(joinWaitlist({ ...person, edition: f.slug, people: 11 }))).toBe('VALIDATION');
    expect(await errorCode(joinWaitlist({ ...person, edition: f.slug, consent: false as never }))).toBe('ZOD');
    expect(await errorCode(joinWaitlist({ ...person, edition: f.slug, website: 'bot' }))).toBe('ZOD');
    expect(await errorCode(joinWaitlist({ ...person, edition: f.slug, sessionId: '00000000-0000-4000-8000-000000000000' }))).toBe('VALIDATION');
  });

  it('elenca in ordine con le posizioni per data, solo a chi può leggere gli ordini', async () => {
    const rows = await listWaitlist(owner, f.slug);
    expect(rows.map((r) => [r.name, r.position])).toEqual([
      ['Anna Bianchi', 1],
      ['Luca Verdi', 2],
      ['Sara Neri', 1],
    ]);
    expect(await errorCode(listWaitlist(anon, f.slug))).toBe('FORBIDDEN');
    expect(await errorCode(listWaitlist(roleOn('cashier', f.slug), f.slug))).toBe('FORBIDDEN');
    expect(await listWaitlist(roleOn('event_manager', f.slug), f.slug)).toHaveLength(3);
  });

  it('cambia stato e nota con il registro, senza contatti nel registro', async () => {
    const [anna] = await listWaitlist(owner, f.slug);
    await updateWaitlistEntry(owner, f.slug, { id: anna.id, status: 'contacted', staffNote: 'richiamare' });
    let rows = await listWaitlist(owner, f.slug);
    expect(rows[0]).toMatchObject({ status: 'contacted', staffNote: 'richiamare', position: 1 });
    expect(rows[0].contactedAt).not.toBeNull();
    await updateWaitlistEntry(owner, f.slug, { id: anna.id, status: 'purchased' });
    rows = await listWaitlist(owner, f.slug);
    expect(rows.map((r) => r.position)).toEqual([null, 1, 1]);
    const [entry] = await getDb().select().from(auditLog).where(eq(auditLog.entityId, anna.id)).limit(1);
    expect(entry?.action).toBe('waitlist.updated');
    expect(JSON.stringify(entry)).not.toContain('example.com');
    expect(await errorCode(updateWaitlistEntry(roleOn('editor', null), f.slug, { id: anna.id, status: 'removed' }))).toBe('FORBIDDEN');
    // Chi ha già preso il posto e si iscrive di nuovo torna in coda.
    await joinWaitlist({ ...person, edition: f.slug, sessionId: f.day1.id });
    expect((await listWaitlist(owner, f.slug))[0].status).toBe('waiting');
  });

  it('non modifica un’edizione archiviata', async () => {
    const [row] = await listWaitlist(owner, f.slug);
    await getDb().update(editions).set({ status: 'archived' }).where(eq(editions.id, f.edition.id));
    expect(await errorCode(updateWaitlistEntry(owner, f.slug, { id: row.id, status: 'removed' }))).toBe('EDITION_ARCHIVED');
  });
});
