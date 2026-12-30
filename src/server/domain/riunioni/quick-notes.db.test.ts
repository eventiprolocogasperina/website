// Appunti veloci della Mini App Telegram: senza riunioni restano in attesa ed entrano nella prossima
// creata; con una riunione in programma finiscono subito nelle sue "cose da discutere".
import { afterAll, describe, expect, it } from 'vitest';
import { DomainError } from '@/server/domain/errors';
import { anon, owner } from '@/test/fixtures';
import { closeTestDb } from '@/test/pg-client';

const r = await import('./index');
const enabled = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!enabled)('appunti per la riunione', () => {
  afterAll(closeTestDb);

  it('solo chi gestisce i soci', async () => {
    await expect(r.addQuickNote(anon, { text: 'Gazebo nuovo' })).rejects.toBeInstanceOf(DomainError);
  });

  it('in attesa finché non c’è una riunione, poi nelle cose da discutere', async () => {
    const now = new Date('2030-01-01T10:00:00Z');
    expect(await r.addQuickNote(owner, { text: 'Comprare un secondo gazebo' }, now)).toEqual({ meeting: null });
    expect((await r.quickNotesInfo(owner, now)).waiting).toBe(1);

    const m = await r.saveMeeting(owner, { body: 'board', title: 'Consiglio di prova', startsAt: '2030-02-10T20:00:00Z', topics: 'Bilancio', agenda: [] });
    const saved = await r.getMeeting(owner, m.id);
    expect(saved.topics).toContain('Bilancio');
    expect(saved.topics).toContain('Comprare un secondo gazebo');
    expect((await r.quickNotesInfo(owner, now)).waiting).toBe(0);

    const added = await r.addQuickNote(owner, { text: 'Chiedere il preventivo per le luci' }, now);
    expect(added.meeting?.id).toBe(m.id);
    expect((await r.getMeeting(owner, m.id)).topics).toContain('Chiedere il preventivo per le luci');
  });
});
