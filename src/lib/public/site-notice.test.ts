import { describe, expect, it } from 'vitest';
import { hideNoticeOn, isNoticeActive, parseSiteNotice, SiteNotice } from './site-notice';

describe('avviso rapido del sito', () => {
  const base = { text: 'Evento rinviato per pioggia', tone: 'warning', until: '2027-01-02T10:00:00.000Z' };

  it('legge un avviso salvato e lo mostra fino alla scadenza', () => {
    const n = parseSiteNotice(JSON.stringify(base));
    expect(n?.text).toBe('Evento rinviato per pioggia');
    expect(isNoticeActive(n, Date.parse('2027-01-02T09:59:00Z'))).toBe(true);
    expect(isNoticeActive(n, Date.parse('2027-01-02T10:00:01Z'))).toBe(false);
  });

  it('ignora valori rotti o vuoti', () => {
    expect(parseSiteNotice('non json')).toBeNull();
    expect(parseSiteNotice(JSON.stringify({ text: 'x' }))).toBeNull();
    expect(isNoticeActive(null)).toBe(false);
  });

  it('accetta solo collegamenti interni', () => {
    expect(SiteNotice.safeParse({ ...base, href: '/zuccaland' }).success).toBe(true);
    expect(SiteNotice.safeParse({ ...base, href: 'https://altro.it' }).success).toBe(false);
    expect(SiteNotice.safeParse({ ...base, href: '//altro.it' }).success).toBe(false);
  });

  it('non compare nelle aree dello staff', () => {
    expect(hideNoticeOn('/admin/ordini')).toBe(true);
    expect(hideNoticeOn('/tg')).toBe(true);
    expect(hideNoticeOn('/zuccaland')).toBe(false);
  });
});
