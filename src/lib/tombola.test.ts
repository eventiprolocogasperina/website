import { describe, expect, it } from 'vitest';
import { estrai, interoUniforme, leggiPartita, nuovaPartita, premioInPalio, rimasti, SMORFIA, TOTALE } from './tombola';

/** Generatore deterministico (mulberry32) per test riproducibili. */
function seme(s: number) {
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

describe('tombola', () => {
  it('estrae tutti i 90 numeri senza ripetizioni, poi si ferma', () => {
    const rng = seme(42);
    const usciti: number[] = [];
    for (let i = 0; i < TOTALE; i++) usciti.push(estrai(usciti, rng)!);
    expect(new Set(usciti).size).toBe(TOTALE);
    expect(Math.min(...usciti)).toBe(1);
    expect(Math.max(...usciti)).toBe(90);
    expect(estrai(usciti, rng)).toBeNull();
    expect(rimasti(usciti)).toEqual([]);
  });

  it('scarta i valori della coda (niente modulo bias)', () => {
    const valori = [0xffff_ffff, 7];
    expect(interoUniforme(90, () => valori.shift()!)).toBe(7);
  });

  it('il primo numero è uniforme: chi-quadro su 90 000 estrazioni', () => {
    const rng = seme(7);
    const conteggi = new Array(TOTALE + 1).fill(0);
    const N = 90_000;
    for (let i = 0; i < N; i++) conteggi[estrai([], rng)!]++;
    const atteso = N / TOTALE;
    const chi2 = conteggi.slice(1).reduce((s, c) => s + (c - atteso) ** 2 / atteso, 0);
    // 89 gradi di libertà: il quantile 0,999 è circa 135.
    expect(chi2).toBeLessThan(135);
  });

  it('una partita rovinata riparte vuota, i doppioni si scartano', () => {
    expect(leggiPartita('{rotto').estratti).toEqual([]);
    const p = nuovaPartita();
    p.estratti = [5, 5, 91, 0, 12];
    expect(leggiPartita(JSON.stringify(p)).estratti).toEqual([5, 12]);
  });

  it('il premio in palio è il primo attivo non ancora vinto', () => {
    const p = nuovaPartita();
    expect(premioInPalio(p)).toBe('ambo');
    p.vincite.ambo.push({ estratti: 6, numero: 10 });
    p.premi.terno.attivo = false;
    expect(premioInPalio(p)).toBe('quaterna');
  });

  it('la Smorfia ha un nome per ogni numero', () => {
    expect(SMORFIA.length).toBe(TOTALE + 1);
    expect(SMORFIA.slice(1).every(Boolean)).toBe(true);
  });
});
