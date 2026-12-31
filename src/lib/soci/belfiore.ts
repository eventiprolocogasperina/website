import 'server-only';
// Codici catastali (Belfiore) di comuni, anche soppressi, con le date di validità, e degli Stati
// esteri. Dati ANPR (Ministero dell'Interno) e ISTAT, estratti dal pacchetto npm codicechiaro 1.0.1
// (licenza MIT, © 2026 CodiceChiaro). Formato: comuni [codice, nome, sigla, dal, al], stati [codice, nome].
import data from './belfiore.json';

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const comuni = data.comuni as Array<[string, string, string, string, string]>;
const stati = data.stati as Array<[string, string]>;

/**
 * Codice del luogo di nascita: il comune con quel nome (e sigla, se c'è) valido alla data di nascita,
 * altrimenti lo Stato estero. `null` se non si trova o se più comuni hanno lo stesso nome senza sigla.
 */
export function placeCode(place: string, province: string | null | undefined, birthDate: string): string | null {
  const n = norm(place);
  if (!n) return null;
  const prov = (province ?? '').trim().toUpperCase();
  if (prov !== 'EE') {
    let hits = comuni.filter((c) => norm(c[1]) === n && (!prov || c[2] === prov));
    const atBirth = hits.filter((c) => (!c[3] || c[3] <= birthDate) && (!c[4] || c[4] >= birthDate));
    if (atBirth.length) hits = atBirth;
    const codes = [...new Set(hits.map((c) => c[0]))];
    if (codes.length === 1) return codes[0];
    if (codes.length > 1) return null;
  }
  return stati.find((s) => norm(s[1]) === n)?.[0] ?? null;
}
