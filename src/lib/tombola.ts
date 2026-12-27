/**
 * Tombola da proiettare (/tombola): estrazione, stato della partita e premi.
 * Tutto resta nel browser (localStorage): niente database, niente dati personali.
 */

export const TOTALE = 90;

export const PREMI = ['ambo', 'terno', 'quaterna', 'cinquina', 'tombola', 'tombolino'] as const;
export type Premio = (typeof PREMI)[number];

export const NOMI_PREMI: Record<Premio, string> = {
  ambo: 'Ambo',
  terno: 'Terno',
  quaterna: 'Quaterna',
  cinquina: 'Cinquina',
  tombola: 'Tombola',
  tombolino: 'Tombolino',
};

export type ImpostazionePremio = { attivo: boolean; descrizione: string };
/** Una vincita: dopo quanti numeri estratti e con quale ultimo numero. */
export type Vincita = { estratti: number; numero: number | null };

export type Partita = {
  v: 1;
  estratti: number[];
  premi: Record<Premio, ImpostazionePremio>;
  vincite: Record<Premio, Vincita[]>;
  smorfia: boolean;
};

export function nuovaPartita(premi?: Partita['premi'], smorfia = true): Partita {
  return {
    v: 1,
    estratti: [],
    premi: premi ?? {
      ambo: { attivo: true, descrizione: '' },
      terno: { attivo: true, descrizione: '' },
      quaterna: { attivo: true, descrizione: '' },
      cinquina: { attivo: true, descrizione: '' },
      tombola: { attivo: true, descrizione: '' },
      tombolino: { attivo: false, descrizione: '' },
    },
    vincite: { ambo: [], terno: [], quaterna: [], cinquina: [], tombola: [], tombolino: [] },
    smorfia,
  };
}

/**
 * Intero uniforme in [0, n) da una sorgente di 32 bit casuali, scartando la coda che
 * altrimenti favorirebbe i primi valori (niente "modulo bias").
 */
export function interoUniforme(n: number, casuale32: () => number): number {
  if (!Number.isInteger(n) || n <= 0) throw new Error('n non valido');
  const limite = Math.floor(0x1_0000_0000 / n) * n;
  for (;;) {
    const x = casuale32() >>> 0;
    if (x < limite) return x % n;
  }
}

/** 32 bit dal generatore crittografico del browser (come estrarre dal sacchetto). */
export function casuale32Crypto(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0];
}

export function rimasti(estratti: readonly number[]): number[] {
  const usciti = new Set(estratti);
  const out: number[] = [];
  for (let n = 1; n <= TOTALE; n++) if (!usciti.has(n)) out.push(n);
  return out;
}

/** Estrae un numero tra quelli rimasti, ognuno con la stessa probabilità. null se sono finiti. */
export function estrai(estratti: readonly number[], casuale32: () => number = casuale32Crypto): number | null {
  const r = rimasti(estratti);
  if (r.length === 0) return null;
  return r[interoUniforme(r.length, casuale32)];
}

/** Legge una partita salvata; se è rovinata o di un'altra versione ne riparte una vuota. */
export function leggiPartita(raw: string | null): Partita {
  if (!raw) return nuovaPartita();
  try {
    const p = JSON.parse(raw) as Partita;
    if (p?.v !== 1 || !Array.isArray(p.estratti)) return nuovaPartita();
    const base = nuovaPartita();
    const visti = new Set<number>();
    const estratti = p.estratti.filter((n) => Number.isInteger(n) && n >= 1 && n <= TOTALE && !visti.has(n) && visti.add(n));
    const premi = { ...base.premi };
    const vincite = { ...base.vincite };
    for (const k of PREMI) {
      const s = p.premi?.[k];
      if (s) premi[k] = { attivo: !!s.attivo, descrizione: String(s.descrizione ?? '').slice(0, 120) };
      const w = p.vincite?.[k];
      if (Array.isArray(w)) vincite[k] = w.filter((x) => x && Number.isInteger(x.estratti));
    }
    return { v: 1, estratti, premi, vincite, smorfia: p.smorfia !== false };
  } catch {
    return nuovaPartita();
  }
}

/** Il prossimo premio in palio: il primo attivo non ancora vinto. */
export function premioInPalio(p: Partita): Premio | null {
  return PREMI.find((k) => p.premi[k].attivo && p.vincite[k].length === 0) ?? null;
}

/** La Smorfia napoletana, in italiano: si mostra sotto il numero estratto (si può spegnere). */
export const SMORFIA: readonly string[] = [
  '',
  "L'Italia", 'La bambina', 'La gatta', 'Il maiale', 'La mano', 'Quella che guarda a terra', 'Il vasino', 'La Madonna', 'La figliolanza', 'I fagioli',
  'I topolini', 'I soldati', "Sant'Antonio", "L'ubriaco", 'Il ragazzo', 'Il sedere', 'La disgrazia', 'Il sangue', 'La risata', 'La festa',
  'La donna nuda', 'Il pazzo', 'Lo scemo', 'Le guardie', 'Natale', 'Nannina', 'Il vaso da notte', 'Il seno', 'Il padre dei bambini', 'Le palle del tenente',
  'Il padrone di casa', 'Il capitone', 'Gli anni di Cristo', 'La testa', "L'uccellino", 'Le nacchere', 'Il monaco', 'Le botte', 'La corda al collo', 'La noia',
  'Il coltello', 'Il caffè', 'La pettegola al balcone', 'Il carcere', 'Il vino buono', 'I soldi', 'Il morto', 'Il morto che parla', 'La carne', 'Il pane',
  'Il giardino', 'La mamma', 'Il vecchio', 'Il cappello', 'La musica', 'La caduta', 'Il gobbo', 'Il pacco', 'I peli', 'Il lamento',
  'Il cacciatore', 'Il morto ammazzato', 'La sposa', 'La marsina', 'Il pianto', 'Le due zitelle', 'Il totano nella chitarra', 'La zuppa cotta', 'Sottosopra', 'Il palazzo',
  "L'uomo da niente", 'La meraviglia', "L'ospedale", 'La grotta', 'Pulcinella', 'La fontana', 'Le gambe delle donne', 'La bella ragazza', 'Il ladro', 'La bocca',
  'I fiori', 'La tavola imbandita', 'Il maltempo', 'La chiesa', 'Le anime del purgatorio', 'La bottega', 'I pidocchi', 'I caciocavalli', 'La vecchia', 'La paura',
];
