// Calcolo del codice fiscale (DM 23/12/1976) da nome, cognome, data e luogo di nascita e sesso.
// Per le omocodie l'Agenzia delle Entrate assegna un codice diverso: il risultato è un suggerimento
// e il campo resta modificabile.

const VOWELS = 'AEIOU';
const MONTHS = 'ABCDEHLMPRST';
const ODD: Record<string, number> = {
  '0': 1, '1': 0, '2': 5, '3': 7, '4': 9, '5': 13, '6': 15, '7': 17, '8': 19, '9': 21,
  A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21, K: 2, L: 4, M: 18,
  N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14, U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23,
};

/** Solo lettere A-Z, senza accenti, spazi e apostrofi. */
const letters = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
const split = (s: string) => {
  const l = letters(s);
  return { cons: [...l].filter((c) => !VOWELS.includes(c)).join(''), vow: [...l].filter((c) => VOWELS.includes(c)).join('') };
};

export function surnameCode(s: string): string {
  const { cons, vow } = split(s);
  return (cons + vow + 'XXX').slice(0, 3);
}

export function nameCode(s: string): string {
  const { cons, vow } = split(s);
  if (cons.length >= 4) return cons[0] + cons[2] + cons[3];
  return (cons + vow + 'XXX').slice(0, 3);
}

export function checkChar(first15: string): string {
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    const c = first15[i];
    sum += i % 2 === 0 ? ODD[c] : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 65;
  }
  return String.fromCharCode(65 + (sum % 26));
}

export type TaxCodeInput = { firstName: string; lastName: string; birthDate: string; sex: 'M' | 'F'; placeCode: string };

/** `birthDate` AAAA-MM-GG, `placeCode` codice catastale (Belfiore) del comune o dello Stato estero. */
export function computeTaxCode(p: TaxCodeInput): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.birthDate);
  if (!m || !/^[A-Z]\d{3}$/.test(p.placeCode) || !letters(p.lastName) || !letters(p.firstName)) return null;
  const month = MONTHS[Number(m[2]) - 1];
  const day = Number(m[3]) + (p.sex === 'F' ? 40 : 0);
  if (!month || Number(m[3]) < 1 || Number(m[3]) > 31) return null;
  const base = surnameCode(p.lastName) + nameCode(p.firstName) + m[1].slice(2) + month + String(day).padStart(2, '0') + p.placeCode;
  return base + checkChar(base);
}
