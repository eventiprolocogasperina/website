// Riunioni su un Postgres vero: proposta, punti dello statuto, avviso in bacheca, verbale approvato,
// impostazioni. Claude non viene chiamato: qui si prova solo ciò che il gestionale calcola da sé.
import { afterAll, describe, expect, it } from 'vitest';
import { DomainError } from '@/server/domain/errors';
import { anon, owner, roleOn } from '@/test/fixtures';
import { closeTestDb } from '@/test/pg-client';

const r = await import('./index');
const ai = await import('./ai');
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

describe.skipIf(!enabled)('riunioni', () => {
  afterAll(closeTestDb);

  it('solo chi gestisce i soci', async () => {
    expect(await errorCode(r.getCalendar(anon, 2027))).toBe('FORBIDDEN');
    expect(await errorCode(r.getCalendar(roleOn('cashier', null), 2027))).toBe('FORBIDDEN');
  });

  it('consiglio: punti dello statuto, verbale da approvare, verbale bloccato dopo l’approvazione', async () => {
    const first = await r.saveMeeting(owner, { body: 'board', title: 'Consiglio di gennaio', startsAt: '2027-01-15T20:00:00Z', agenda: [] });
    const second = await r.saveMeeting(owner, { body: 'board', title: 'Consiglio di febbraio', startsAt: '2027-02-15T20:00:00Z', agenda: [] });
    const ctx = await r.meetingContext(owner, await r.getMeeting(owner, second.id));
    const titles = ctx.ruleItems.map((i) => i.title);
    expect(titles.some((t) => t.startsWith('Approvazione del verbale'))).toBe(true);
    expect(titles.some((t) => t.includes('bilancio di esercizio 2026'))).toBe(true);
    expect(titles.at(-1)).toBe('Varie ed eventuali');

    expect(await errorCode(r.setMinutesApproved(owner, first.id, true))).toBe('VALIDATION');
    await r.saveMeeting(owner, { id: first.id, body: 'board', title: 'Consiglio di gennaio', startsAt: '2027-01-15T20:00:00Z', agenda: [], minutes: 'Verbale.' });
    await r.setMinutesApproved(owner, first.id, true);
    expect((await r.getMeeting(owner, first.id)).status).toBe('held');
    expect(await errorCode(r.saveMeeting(owner, { id: first.id, body: 'board', title: 'Consiglio di gennaio', startsAt: '2027-01-15T20:00:00Z', agenda: [], minutes: 'Cambiato.' }))).toBe('CONFLICT');
    expect(await errorCode(r.deleteMeeting(owner, first.id))).toBe('CONFLICT');
    const after = await r.meetingContext(owner, await r.getMeeting(owner, second.id));
    expect(after.ruleItems.some((i) => i.title.startsWith('Approvazione del verbale'))).toBe(false);
  });

  it('assemblea: seconda convocazione obbligatoria per la bacheca, avviso segnato, scadenze dell’anno', async () => {
    const a = await r.saveMeeting(owner, { body: 'assembly', title: 'Assemblea per il bilancio 2026', startsAt: '2027-04-28T16:00:00Z', location: 'Sede', agenda: [{ title: 'Approvazione del bilancio di esercizio 2026' }] });
    expect(await errorCode(r.publishConvocation(owner, a.id))).toBe('VALIDATION');
    expect(await errorCode(r.saveMeeting(owner, { body: 'assembly', title: 'Sbagliata', startsAt: '2027-04-28T16:00:00Z', secondCallAt: '2027-04-28T15:00:00Z', agenda: [] }))).toBe('ZOD');
    await r.saveMeeting(owner, { id: a.id, body: 'assembly', title: 'Assemblea per il bilancio 2026', startsAt: '2027-04-28T16:00:00Z', secondCallAt: '2027-04-29T16:00:00Z', location: 'Sede', agenda: [{ title: 'Approvazione del bilancio di esercizio 2026' }] });
    const { postId } = await r.publishConvocation(owner, a.id);
    expect(postId).toBeTruthy();
    const text = r.convocationText(await r.getMeeting(owner, a.id));
    expect(text).toContain('seconda convocazione');
    expect(text).toContain('1. Approvazione del bilancio');
    await r.markConvened(owner, a.id, '2027-04-10T09:00:00Z');
    expect((await r.getMeeting(owner, a.id)).status).toBe('convened');
    const cal = await r.getCalendar(owner, 2027);
    expect(cal.obligations.find((o) => o.key === 'assembly-budget')?.done).toBe(true);
    expect(cal.obligations.find((o) => o.key === 'assembly-notice')?.due).toBe('2027-04-17');
  });

  it('impostazioni: modello proposto finché non se ne salva uno, mandato del Consiglio', async () => {
    expect((await r.getRiunioniSettings(owner)).templateIsDefault).toBe(true);
    await r.saveRiunioniSettings(owner, { template: 'VERBALE [data]', boardElectedOn: '2023-05-20' });
    const s = await r.getRiunioniSettings(owner);
    expect(s).toMatchObject({ template: 'VERBALE [data]', templateIsDefault: false, boardElectedOn: '2023-05-20' });
    expect((await r.getCalendar(owner, 2027)).obligations.some((o) => o.key === 'elections')).toBe(true);
    await r.saveRiunioniSettings(owner, { template: r.DEFAULT_TEMPLATE, boardElectedOn: '' });
    expect((await r.getRiunioniSettings(owner)).templateIsDefault).toBe(true);
  });

  it('chiave di Claude: serve un utente con email, mai senza', async () => {
    const st = await ai.getOwnAiKeyStatus(owner);
    expect(st.keys.claude.configured || st.keys.gemini.configured).toBe(false);
    expect(await errorCode(ai.setOwnAiKey(owner, 'claude', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz'))).toBe('FORBIDDEN');
    expect(await errorCode(ai.setOwnAiKey(owner, 'gemini', 'AIzaSyabcdefghijklmnopqrstuvwxyz0123456'))).toBe('FORBIDDEN');
  });

  it('bozza semplice senza chiavi: compila e salva il verbale', async () => {
    const { id } = await r.saveMeeting(owner, { body: 'board', title: 'Consiglio di marzo', startsAt: '2027-03-10T19:00:00Z', location: 'Sede', agenda: [{ title: 'Programma estivo' }, { title: 'Varie ed eventuali' }], attendees: 'Presenti 6 consiglieri su 8.', notes: '1. Si approva il programma.' });
    const { minutes } = await ai.draftMinutes(owner, id, 'plain');
    expect(minutes).toContain('Si approva il programma.');
    expect((await r.getMeeting(owner, id)).minutes).toBe(minutes);
  });
});
