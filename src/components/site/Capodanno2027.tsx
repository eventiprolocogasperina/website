'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Schermata di Capodanno in homepage: fuochi d'artificio che formano "2027" e un augurio.
 * Compare solo il 1° gennaio 2027 (ora di Roma), una volta per sessione del browser, dura
 * 15 secondi e si chiude con il pulsante, con Esc o con "Entra nel sito".
 * Anteprima in qualunque giorno: /?capodanno=anteprima
 * La data si controlla nel browser, così la cache delle pagine pubbliche non conta.
 */

const GIORNO = '2027-01-01';
const DURATA_MS = 15_000;
const CHIAVE_SESSIONE = 'pl-capodanno-2027';
const TESTO = '2027';

const ORO = ['#EDAF42', '#F8DFA9', '#FFD37A', '#FFF4DC', '#F5C25E'];
const FESTA = ['#EDAF42', '#FFF4DC', '#7FB2F0', '#FF7A6B', '#B9F27C', '#F8DFA9', '#E59BFF'];

function oggiARoma(): string {
  const parti = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const v = (t: string) => parti.find((p) => p.type === t)?.value ?? '';
  return `${v('year')}-${v('month')}-${v('day')}`;
}

function daMostrare(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('capodanno') === 'anteprima') return true;
    if (oggiARoma() !== GIORNO) return false;
    return sessionStorage.getItem(CHIAVE_SESSIONE) !== '1';
  } catch {
    return false;
  }
}

type Scintilla = {
  x: number; y: number; vx: number; vy: number;
  tx: number; ty: number; // punto del numero (solo per quelle che formano il 2027)
  colore: string; r: number; nata: number; vita: number; forma: boolean; fase: number;
};
type Razzo = { x: number; y: number; sx: number; sy: number; ex: number; ey: number; partenza: number; durata: number; cifra: number; esploso: boolean; colore: string };

const casuale = (a: number, b: number) => a + Math.random() * (b - a);
const scegli = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

/** Punti di ogni cifra di "2027", campionati da un canvas fuori schermo. */
function puntiDelNumero(L: number, H: number, font: string, mobile: boolean) {
  const size = Math.min(L * (mobile ? 0.4 : 0.3), H * 0.36, 340);
  const off = document.createElement('canvas');
  off.width = Math.ceil(L);
  off.height = Math.ceil(size * 1.3);
  const c = off.getContext('2d', { willReadFrequently: true })!;
  c.font = `400 ${size}px ${font}`;
  c.textBaseline = 'middle';
  const spazio = size * 0.04;
  const larghezze = [...TESTO].map((ch) => c.measureText(ch).width);
  const totale = larghezze.reduce((a, b) => a + b, 0) + spazio * (TESTO.length - 1);
  const cy = H * 0.44;
  const passo = Math.max(3, Math.round(size / (mobile ? 28 : 46)));
  let x = (L - totale) / 2;
  const cifre: { cx: number; cy: number; punti: { x: number; y: number }[] }[] = [];
  [...TESTO].forEach((ch, i) => {
    c.clearRect(0, 0, off.width, off.height);
    c.fillStyle = '#fff';
    c.fillText(ch, x, off.height / 2);
    const dati = c.getImageData(0, 0, off.width, off.height).data;
    const punti: { x: number; y: number }[] = [];
    for (let py = 0; py < off.height; py += passo) {
      for (let px = Math.floor(x); px < x + larghezze[i]; px += passo) {
        if (dati[(py * off.width + px) * 4 + 3] > 128) punti.push({ x: px + casuale(-0.6, 0.6), y: cy - off.height / 2 + py + casuale(-0.6, 0.6) });
      }
    }
    cifre.push({ cx: x + larghezze[i] / 2, cy, punti });
    x += larghezze[i] + spazio;
  });
  return { cifre, size, cy, punto: passo * 0.42 };
}

export function Capodanno2027() {
  const [aperta, setAperta] = useState(false);
  const [uscita, setUscita] = useState(false);
  const [posizioni, setPosizioni] = useState<{ sopra: number; sotto: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fontRef = useRef<HTMLSpanElement>(null);
  const chiudiRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => { if (daMostrare()) setAperta(true); }, 250);
    return () => window.clearTimeout(t);
  }, []);

  const chiudi = useCallback(() => {
    try { sessionStorage.setItem(CHIAVE_SESSIONE, '1'); } catch { /* niente */ }
    setUscita(true);
    window.setTimeout(() => setAperta(false), 600);
  }, []);

  // Durata, tasto Esc, scroll bloccato sotto la schermata.
  useEffect(() => {
    if (!aperta) return;
    const t = window.setTimeout(chiudi, DURATA_MS);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') chiudi(); };
    window.addEventListener('keydown', esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    chiudiRef.current?.focus({ preventScroll: true });
    return () => { window.clearTimeout(t); window.removeEventListener('keydown', esc); document.body.style.overflow = overflow; };
  }, [aperta, chiudi]);

  // Animazione.
  useEffect(() => {
    if (!aperta) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    const ridotto = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let attivo = true;

    const avvia = async () => {
      try { await document.fonts.ready; } catch { /* font di ripiego */ }
      if (!attivo) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const L = window.innerWidth;
      const H = window.innerHeight;
      canvas.width = Math.round(L * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const mobile = L < 700;
      const font = fontRef.current ? getComputedStyle(fontRef.current).fontFamily : 'Impact, sans-serif';
      const { cifre, size, cy, punto } = puntiDelNumero(L, H, font, mobile);
      setPosizioni({ sopra: cy - size * 0.6 - 56, sotto: cy + size * 0.58 });

      const scintille: Scintilla[] = [];
      const razzi: Razzo[] = [];
      const inizio = performance.now();

      // Con "riduci movimento": il numero compare già formato, senza scoppi.
      if (ridotto) {
        cifre.forEach((d) => d.punti.forEach((p) => scintille.push({ x: p.x, y: p.y, vx: 0, vy: 0, tx: p.x, ty: p.y, colore: scegli(ORO), r: punto * casuale(0.8, 1.15), nata: 0, vita: Infinity, forma: true, fase: Math.random() * 6 })));
      } else {
        cifre.forEach((d, i) => {
          razzi.push({ x: 0, y: 0, sx: d.cx + casuale(-L * 0.08, L * 0.08), sy: H + 10, ex: d.cx, ey: d.cy, partenza: 250 + i * 420, durata: 900, cifra: i, esploso: false, colore: '#FFE9B8' });
        });
      }
      let prossimoFuoco = 3200;

      const esplodi = (x: number, y: number, n: number, colori: string[], forza: number, adesso: number) => {
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2 + casuale(-0.08, 0.08);
          const v = forza * casuale(0.55, 1);
          scintille.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, tx: 0, ty: 0, colore: scegli(colori), r: casuale(1, 2), nata: adesso, vita: casuale(900, 1600), forma: false, fase: 0 });
        }
      };

      const frame = (ora: number) => {
        if (!attivo) return;
        const t = ora - inizio;
        // Scia: si cancella un po' il fotogramma precedente.
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(0, 0, L, H);
        ctx.globalCompositeOperation = 'lighter';

        // Razzi che salgono verso le cifre.
        for (const r of razzi) {
          if (r.esploso || t < r.partenza) continue;
          const p = Math.min(1, (t - r.partenza) / r.durata);
          const e = 1 - Math.pow(1 - p, 3);
          r.x = r.sx + (r.ex - r.sx) * e + Math.sin(p * 14) * 2 * (1 - p);
          r.y = r.sy + (r.ey - r.sy) * e;
          ctx.fillStyle = r.colore;
          ctx.beginPath(); ctx.arc(r.x, r.y, 2.4, 0, Math.PI * 2); ctx.fill();
          if (Math.random() < 0.8) scintille.push({ x: r.x, y: r.y, vx: casuale(-0.4, 0.4), vy: casuale(0.6, 1.6), tx: 0, ty: 0, colore: '#FFC66B', r: casuale(0.7, 1.4), nata: t, vita: casuale(250, 500), forma: false, fase: 0 });
          if (p >= 1) {
            r.esploso = true;
            // Le scintille dello scoppio volano verso i punti della cifra.
            for (const pt of cifre[r.cifra].punti) {
              const a = Math.random() * Math.PI * 2;
              const v = casuale(2, 9);
              scintille.push({ x: r.x, y: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, tx: pt.x, ty: pt.y, colore: scegli(ORO), r: punto * casuale(0.8, 1.15), nata: t, vita: Infinity, forma: true, fase: Math.random() * 6 });
            }
            esplodi(r.x, r.y, mobile ? 40 : 70, FESTA, size * 0.035, t);
          }
        }

        // Fuochi di contorno, dopo che il numero si è formato.
        if (!ridotto && t > prossimoFuoco && t < DURATA_MS - 1200) {
          // Ai lati del numero sul computer; sopra o sotto sul telefono, per non coprire le scritte.
          const [fx, fy] = mobile
            ? [L * casuale(0.15, 0.85), H * (Math.random() < 0.5 ? casuale(0.06, 0.14) : casuale(0.74, 0.88))]
            : [L * (Math.random() < 0.5 ? casuale(0.06, 0.24) : casuale(0.76, 0.94)), H * casuale(0.12, 0.38)];
          esplodi(fx, fy, mobile ? 50 : 90, [scegli(FESTA), scegli(FESTA)], casuale(3.5, 6), t);
          prossimoFuoco = t + casuale(550, 1100);
        }

        for (let i = scintille.length - 1; i >= 0; i--) {
          const s = scintille[i];
          const eta = t - s.nata;
          let alfa = 1;
          if (s.forma) {
            if (eta < 380) {
              s.vx *= 0.9; s.vy *= 0.9;
              s.x += s.vx; s.y += s.vy;
            } else {
              const k = Math.min(0.16, 0.03 + (eta - 380) / 9000);
              s.x += (s.tx - s.x) * k; s.y += (s.ty - s.y) * k;
            }
            alfa = 0.65 + 0.35 * Math.sin(t / 180 + s.fase);
          } else {
            if (eta > s.vita) { scintille.splice(i, 1); continue; }
            s.vx *= 0.975; s.vy = s.vy * 0.975 + 0.045;
            s.x += s.vx; s.y += s.vy;
            alfa = 1 - eta / s.vita;
          }
          ctx.globalAlpha = Math.max(0, alfa);
          ctx.fillStyle = s.colore;
          ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };
    avvia();
    return () => { attivo = false; cancelAnimationFrame(raf); };
  }, [aperta]);

  if (!aperta) return null;

  return (
    <div className={`ny27${uscita ? ' ny27-esce' : ''}`} role="dialog" aria-modal="true" aria-labelledby="ny27-titolo">
      <canvas ref={canvasRef} className="ny27-cielo" aria-hidden="true" />
      <span ref={fontRef} className="ny27-font" aria-hidden="true">2027</span>
      <button ref={chiudiRef} type="button" className="ny27-chiudi" onClick={chiudi} aria-label="Chiudi gli auguri">
        Chiudi <span aria-hidden="true">✕</span>
      </button>
      <p className="ny27-occhiello" style={posizioni ? { top: posizioni.sopra } : undefined}>Pro Loco Gasperina vi augura buon anno</p>
      <h2 id="ny27-titolo" className="ny27-sr">Buon 2027</h2>
      <div className="ny27-testo" style={posizioni ? { top: posizioni.sotto } : undefined}>
        <p className="ny27-sotto">A un anno pieno di nuove emozioni</p>
        <button type="button" className="ny27-entra" onClick={chiudi}>Entra nel sito</button>
      </div>
      <div className="ny27-barra" aria-hidden="true"><span /></div>
    </div>
  );
}
