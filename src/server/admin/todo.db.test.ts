// Da fare, Novità e numeri della Panoramica su un Postgres vero: permessi, soci, riunioni, edizioni.
import { afterAll, describe, expect, it } from 'vitest';
import { createEdition, owner, roleOn } from '@/test/fixtures';
import { closeTestDb } from '@/test/pg-client';

const enabled = !!process.env.TEST_DATABASE_URL;
const { getTodo } = await import('./todo');
const { getNews } = await import('./news');
const { membersOverview, editionsPulse } = await import('./overview');
const soci = await import('@/server/domain/soci');
const riunioni = await import('@/server/domain/riunioni');
const { listEditions } = await import('@/server/domain/editions');

const letters = () => Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const person = (email: string) => ({
  firstName: 'Anna',
  lastName: 'Bianchi',
  birthPlace: 'Catanzaro',
  birthDate: '1990-05-04',
  taxCode: `${letters()}90E44C352X`,
  city: 'Gasperina',
  address: 'Via Roma',
  phone: '+39 333 7654321',
  email,
  memberType: 'ordinario' as const,
});

describe.skipIf(!enabled)('panoramica e campanella', () => {
  afterAll(closeTestDb);

  it('soci: domande da valutare solo a chi gestisce i soci, quote in Novità, numeri della Panoramica', async () => {
    const now = new Date();
    await soci.addMemberManually(owner, { ...person('domanda@example.com'), admitted: false });
    const member = await soci.addMemberManually(owner, { ...person('socio@example.com'), admitted: true });
    await soci.recordFeePayment(owner, { memberId: member.id, year: Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric' }).format(now)), method: 'cash' });

    const eds = await listEditions();
    const mine = await getTodo(owner, eds);
    expect(mine.items.find((i) => i.key === 'applications')).toMatchObject({ count: 1, href: '/admin/soci' });
    expect(mine.badges.members).toBe(1);

    const cashier = await getTodo(roleOn('cashier', null), eds);
    expect(cashier.items.some((i) => i.key === 'applications')).toBe(false);
    expect(cashier.badges.members).toBe(0);

    const o = await membersOverview(now);
    expect(o).toMatchObject({ applied: 1, admitted: 1, inGoodStanding: 1, toRenew: 0 });

    const news = await getNews(owner);
    expect(news.some((n) => n.kind === 'member' && n.text.includes('incassata in contanti') && n.text.endsWith('Anna B.'))).toBe(true);
    expect(await getNews(roleOn('cashier', null))).toEqual([]);
  });

  it('riunioni: avviso in ritardo in rosso e verbale da completare', async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000);
    const late = await riunioni.saveMeeting(owner, { body: 'board', title: 'Consiglio urgente da avvisare', startsAt: soon.toISOString(), agenda: [] });
    const past = await riunioni.saveMeeting(owner, { body: 'board', title: 'Consiglio passato', startsAt: new Date(Date.now() - 10 * 86_400_000).toISOString(), agenda: [] });
    await riunioni.markConvened(owner, past.id, new Date(Date.now() - 20 * 86_400_000).toISOString());

    const todo = await getTodo(owner, await listEditions());
    expect(todo.items.find((i) => i.key === `convene-${late.id}`)).toMatchObject({ urgent: true, href: `/admin/riunioni/${late.id}` });
    expect(todo.items.some((i) => i.key === `minutes-${past.id}` || i.key === 'minutes')).toBe(true);
    expect(todo.badges.meetings).toBeGreaterThanOrEqual(2);
  });

  it('edizioni: finita ma ancora in vendita va dichiarata conclusa; biglietti e capienza', async () => {
    const f = await createEdition({ status: 'on_sale' });
    const eds = await listEditions();
    const todo = await getTodo(owner, eds);
    expect(todo.items.find((i) => i.key === `conclude-${f.slug}`)).toMatchObject({ href: `/admin/e/${f.slug}` });
    expect((await getTodo(roleOn('event_manager', 'altra-edizione'), eds)).items.some((i) => i.key === `conclude-${f.slug}`)).toBe(false);

    const pulse = await editionsPulse([f.edition.id]);
    expect(pulse.get(f.edition.id)).toEqual({ sold: 0, capacity: 1002, openRegisters: 0 });
  });
});
