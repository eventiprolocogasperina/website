// Avviso rapido in cima al sito: salvato in site_settings, con scadenza, solo con content.edit.
import { afterAll, describe, expect, it } from 'vitest';
import { isNoticeActive } from '@/lib/public/site-notice';
import { DomainError } from '@/server/domain/errors';
import { owner, roleOn } from '@/test/fixtures';
import { closeTestDb } from '@/test/pg-client';

const n = await import('./notice');
const enabled = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!enabled)('avviso sul sito', () => {
  afterAll(closeTestDb);

  it('si pubblica, scade e si toglie', async () => {
    await expect(n.saveSiteNotice(roleOn('cashier', null), { text: 'Rinviato', hours: 24 })).rejects.toBeInstanceOf(DomainError);
    const now = new Date('2030-01-01T10:00:00Z');
    const saved = await n.saveSiteNotice(owner, { text: 'Evento rinviato per pioggia', href: '/zuccaland', tone: 'danger', hours: 6 }, now);
    expect(saved.until).toBe('2030-01-01T16:00:00.000Z');
    const read = await n.currentSiteNotice();
    expect(read?.text).toBe('Evento rinviato per pioggia');
    expect(isNoticeActive(read, Date.parse('2030-01-01T15:59:00Z'))).toBe(true);
    expect(isNoticeActive(read, Date.parse('2030-01-01T16:01:00Z'))).toBe(false);
    await expect(n.saveSiteNotice(owner, { text: 'x', hours: 6 })).rejects.toThrow();
    await expect(n.saveSiteNotice(owner, { text: 'Troppo a lungo', hours: 24 * 30 })).rejects.toThrow();
    await n.clearSiteNotice(owner);
    expect(await n.currentSiteNotice()).toBeNull();
  });
});
