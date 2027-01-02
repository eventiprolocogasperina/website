// Modalità boost su un Postgres vero: accensione con scadenza, spegnimento, permessi, registro.
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { auditLog, siteSettings } from '@/server/db/schema';
import { owner, roleOn } from '@/test/fixtures';
import { closeTestDb, getDb } from '@/test/pg-client';
import { BOOST_KEY, boostOn, boostUntil, refreshPublicSite, setBoost } from './boost';

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));

const enabled = !!process.env.TEST_DATABASE_URL;
afterAll(() => (enabled ? closeTestDb() : undefined));

describe.skipIf(!enabled)('modalità boost', () => {
  it('si accende per i giorni scelti, scade da sola e si spegne', async () => {
    const now = new Date('2027-01-02T12:00:00Z');
    const until = await setBoost(owner, 3, now);
    expect(until).toBe('2027-01-05T12:00:00.000Z');
    expect(await boostUntil(now)).toBe(until);
    expect(await boostOn(new Date('2027-01-05T11:59:00Z'))).toBe(true);
    expect(await boostOn(new Date('2027-01-05T12:01:00Z'))).toBe(false);

    await setBoost(owner, 0, now);
    expect(await boostOn(now)).toBe(false);
    const rows = await getDb().select().from(siteSettings).where(eq(siteSettings.key, BOOST_KEY));
    expect(rows).toHaveLength(0);
    const log = await getDb().select().from(auditLog).where(and(eq(auditLog.entityId, BOOST_KEY)));
    expect(log.map((r) => r.action)).toEqual(expect.arrayContaining(['system.boost_on', 'system.boost_off']));
  });

  it('solo chi gestisce le impostazioni; durate libere rifiutate', async () => {
    await expect(setBoost(roleOn('editor', null), 1)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(setBoost(owner, 2)).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(refreshPublicSite(roleOn('cashier', null))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(refreshPublicSite(roleOn('editor', null))).resolves.toBeUndefined();
  });
});
