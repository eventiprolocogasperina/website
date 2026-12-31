import { describe, expect, it } from 'vitest';
import { DEFAULT_SPLASH, hideSplashOn, isSplashActive, parseSplash, SplashScreen } from './splash';

describe('schermata d’apertura', () => {
  it('senza riga salvata usa Capodanno 2027, attivo per tutto il 1° gennaio ora di Roma', () => {
    const s = parseSplash(null);
    expect(s).toEqual(DEFAULT_SPLASH);
    expect(isSplashActive(s, Date.parse('2026-12-31T22:59:59Z'))).toBe(false); // 23:59:59 del 31 a Roma
    expect(isSplashActive(s, Date.parse('2026-12-31T23:00:00Z'))).toBe(true); // mezzanotte a Roma
    expect(isSplashActive(s, Date.parse('2027-01-01T22:59:59Z'))).toBe(true);
    expect(isSplashActive(s, Date.parse('2027-01-01T23:00:00Z'))).toBe(false);
  });

  it('spenta non compare; JSON rovinato = nessuna schermata', () => {
    expect(isSplashActive({ ...DEFAULT_SPLASH, enabled: false }, Date.parse('2027-01-01T10:00:00Z'))).toBe(false);
    expect(parseSplash('{rotto')).toBeNull();
    expect(parseSplash(JSON.stringify({ title: '' }))).toBeNull();
  });

  it('rifiuta periodi al contrario, troppo lunghi e link esterni', () => {
    expect(SplashScreen.safeParse({ ...DEFAULT_SPLASH, until: DEFAULT_SPLASH.from }).success).toBe(false);
    expect(SplashScreen.safeParse({ ...DEFAULT_SPLASH, until: '2027-03-01T00:00:00+01:00' }).success).toBe(false);
    expect(SplashScreen.safeParse({ ...DEFAULT_SPLASH, buttonHref: 'https://esempio.it' }).success).toBe(false);
    expect(SplashScreen.safeParse({ ...DEFAULT_SPLASH, buttonHref: '/zuccaland' }).success).toBe(true);
  });

  it('mai in admin, cassa, scanner e pagamento', () => {
    for (const p of ['/admin', '/admin/sito', '/cassa', '/scanner', '/tg', '/acquista/zuccaland-2027', '/paga/1']) expect(hideSplashOn(p)).toBe(true);
    for (const p of ['/', '/eventi', '/zuccaland']) expect(hideSplashOn(p)).toBe(false);
  });
});
