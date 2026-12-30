// Codici sconto "veloci", scritti a parole: "10% natale fino al 6/1", "SPONSORBAR 5 euro una volta".
// Funzioni pure, condivise dal comando /sconto del bot Telegram e dalla Mini App, così si comportano
// allo stesso modo. Il risultato va poi a saveDiscount (src/server/domain/catalog), che controlla di nuovo
// tutto sul server (§18.1).
import { addDaysToKey } from '@/lib/dates';

export const DISCOUNT_COMMAND = '/sconto';

export type EditionOption = { slug: string; title: string; status: string; startsAt: Date | null };

export type DiscountDraft = {
  code: string;
  /** true se il codice l'ha inventato il bot. */
  generated: boolean;
  kind: 'percent' | 'fixed';
  /** Percentuale 1–100 oppure centesimi. */
  value: number;
  edition: { slug: string; title: string };
  maxUses: number | null;
  validFrom: string | null;
  validUntil: string | null;
};

export function isDiscountCommand(text: string | undefined | null): boolean {
  const first = (text ?? '').trimStart().split(/\s/, 1)[0] ?? '';
  return first.split('@')[0].toLowerCase() === DISCOUNT_COMMAND;
}

const MONTHS: Record<string, number> = {
  gen: 1, gennaio: 1, feb: 2, febbraio: 2, mar: 3, marzo: 3, apr: 4, aprile: 4, mag: 5, maggio: 5, giu: 6, giugno: 6,
  lug: 7, luglio: 7, ago: 8, agosto: 8, set: 9, sett: 9, settembre: 9, ott: 10, ottobre: 10, nov: 11, novembre: 11, dic: 12, dicembre: 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const DATE_RE = `(oggi|domani|\\d{1,2}[/.-]\\d{1,2}(?:[/.-]\\d{2,4})?|\\d{1,2}\\s+(?:${MONTH_RE})\\.?(?:\\s+\\d{4})?)`;

/** La data scritta ha l'anno ("5/1/27", "6 gennaio 2027")? */
const hasYear = (raw: string) => /\d[/.-]\d{1,2}[/.-]\d{2,4}$|\s\d{4}$/.test(raw.trim());

const pad = (n: number) => String(n).padStart(2, '0');

/** "31/10", "31 ottobre 2027", "domani" → AAAA-MM-GG. Senza anno: la prima data da oggi in poi. */
export function parseItalianDate(raw: string, today: string): string | null {
  const s = raw.trim().toLowerCase();
  if (s === 'oggi') return today;
  if (s === 'domani') return addDaysToKey(today, 1);
  let d: number, m: number, y: number | null;
  const num = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  const word = s.match(new RegExp(`^(\\d{1,2})\\s+(${MONTH_RE})\\.?(?:\\s+(\\d{4}))?$`));
  if (num) [d, m, y] = [+num[1], +num[2], num[3] ? +num[3] : null];
  else if (word) [d, m, y] = [+word[1], MONTHS[word[2]], word[3] ? +word[3] : null];
  else return null;
  if (y !== null && y < 100) y += 2000;
  const make = (year: number) => `${year}-${pad(m)}-${pad(d)}`;
  const valid = (key: string) => {
    const t = new Date(`${key}T12:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.getUTCDate() === d && t.getUTCMonth() + 1 === m;
  };
  const thisYear = +today.slice(0, 4);
  const key = y !== null ? make(y) : make(thisYear) >= today ? make(thisYear) : make(thisYear + 1);
  return valid(key) ? key : null;
}

/** L'edizione nominata nel testo: per ogni parola, la più recente il cui nome o slug la contiene. */
export function findEdition(words: string[], rows: EditionOption[]): EditionOption | null {
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  for (const w of words.map(norm).filter((w) => w.length >= 4)) {
    const exact = rows.find((r) => r.slug === w);
    if (exact) return exact;
    const hits = rows.filter((r) => r.slug.includes(w) || norm(r.title).includes(w));
    if (hits.length) return hits.sort((a, b) => (b.startsAt?.getTime() ?? 0) - (a.startsAt?.getTime() ?? 0))[0];
  }
  return null;
}

/** Codice inventato: prima parola dell'edizione + valore + 3 caratteri, es. ZUCCALAND10-K7P. */
export function generateCode(edition: { title: string }, kind: 'percent' | 'fixed', value: number, random: () => number = Math.random): string {
  const word = edition.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').trim().split(/\s+/)[0]?.slice(0, 12) || 'PROLOCO';
  const amount = kind === 'percent' ? String(value) : String(Math.round(value / 100));
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const tail = Array.from({ length: 3 }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
  return `${word}${amount}-${tail}`;
}

const WORDS_NOT_CODES = new Set(['EUR', 'EURO', 'MAX', 'DAL', 'AL', 'USI', 'PER']);

/**
 * Capisce la richiesta scritta a parole. `fallback` è l'edizione da usare se il testo non ne nomina
 * una (quella in corso, se è una sola).
 */
export function parseDiscountRequest(
  text: string,
  rows: EditionOption[],
  opts: { today: string; fallback: EditionOption | null; random?: () => number },
): DiscountDraft | { error: string } {
  let rest = text.trim().replace(/^\S+\s*/, isDiscountCommand(text) ? '' : '$&').replace(/\s+/g, ' ');
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (m) rest = `${rest.slice(0, m.index)} ${rest.slice(m.index! + m[0].length)}`.replace(/\s+/g, ' ');
    return m;
  };

  // Valore
  let kind: 'percent' | 'fixed';
  let value: number;
  const pct = take(/(\d{1,3})(?:[.,]\d+)?\s*(?:%|per\s*cento\b)/i);
  const eur = pct ? null : take(/(?:€\s*(\d+(?:[.,]\d{1,2})?))|(?:(\d+(?:[.,]\d{1,2})?)\s*(?:€|euro\b|eur\b))/i);
  if (pct) {
    kind = 'percent';
    value = +pct[1];
    if (value < 1 || value > 100) return { error: 'La percentuale va da 1 a 100.' };
  } else if (eur) {
    kind = 'fixed';
    value = Math.round(parseFloat((eur[1] ?? eur[2]).replace(',', '.')) * 100);
    if (!(value > 0)) return { error: 'L’importo dello sconto deve essere più di 0 €.' };
  } else {
    return { error: 'Non trovo quanto scontare: scrivi ad esempio “10%” oppure “5 euro”.' };
  }

  // Date
  const range = take(new RegExp(`\\bdal\\s+${DATE_RE}\\s+(?:al|fino al)\\s+${DATE_RE}`, 'i'));
  const fromM = range ? null : take(new RegExp(`\\b(?:dal|da|a partire dal)\\s+${DATE_RE}`, 'i'));
  const untilM = range ? null : take(new RegExp(`\\b(?:fino al|fino a|entro il|entro|scade il|scade|scadenza|valido fino al|al)\\s+${DATE_RE}`, 'i'));
  const validFrom = range ? parseItalianDate(range[1], opts.today) : fromM ? parseItalianDate(fromM[1], opts.today) : null;
  let validUntil = range ? parseItalianDate(range[2], opts.today) : untilM ? parseItalianDate(untilM[1], opts.today) : null;
  if ((range || fromM) && !validFrom) return { error: 'Non capisco la data di inizio: scrivila come 1/12 o 1 dicembre.' };
  if ((range || untilM) && !validUntil) return { error: 'Non capisco la data di fine: scrivila come 31/12 o 31 dicembre.' };
  // "dal 20/12 al 6/1": senza anno, la fine viene dopo l'inizio.
  if (validFrom && validUntil && validUntil < validFrom && range && !hasYear(range[2])) validUntil = `${+validUntil.slice(0, 4) + 1}${validUntil.slice(4)}`;
  if (validFrom && validUntil && validUntil < validFrom) return { error: 'La fine della validità viene prima dell’inizio.' };

  // Utilizzi
  let maxUses: number | null = null;
  if (take(/\b(?:una sola volta|una volta|un solo uso|un uso|monouso|1 volta)\b/i)) maxUses = 1;
  else {
    const n = take(/\b(?:max(?:imo)?\s*)?(\d{1,6})\s*(?:usi|utilizzi|volte|persone|ordini)\b/i) ?? take(/\b(?:max|massimo)\s*(\d{1,6})\b/i);
    if (n) maxUses = +n[1];
    if (maxUses === 0) return { error: 'Il numero di utilizzi deve essere almeno 1.' };
  }
  if (take(/\b(?:illimitat[oi]|senza limiti?)\b/i)) maxUses = null;

  // Codice: dopo "codice", oppure una parola tutta in maiuscolo.
  let code: string | null = null;
  const named = take(/\bcodice\s+([A-Za-z0-9_-]{3,30})\b/i);
  if (named) code = named[1].toUpperCase();
  else {
    const upper = rest.split(' ').find((w) => /^[A-Z][A-Z0-9_-]{2,29}$/.test(w) && !WORDS_NOT_CODES.has(w));
    if (upper) {
      code = upper;
      rest = rest.replace(upper, ' ');
    }
  }

  // Edizione: con le parole che restano.
  const edition = findEdition(rest.split(/[\s,;.]+/), rows) ?? opts.fallback;
  if (!edition) return { error: 'Per quale edizione? Aggiungi una parte del nome, ad esempio “zuccaland”. Scrivi /edizioni per l’elenco.' };

  const generated = !code;
  return {
    code: code ?? generateCode(edition, kind, value, opts.random),
    generated,
    kind,
    value,
    edition: { slug: edition.slug, title: edition.title },
    maxUses,
    validFrom,
    validUntil,
  };
}

