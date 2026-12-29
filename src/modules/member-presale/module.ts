import { z } from 'zod';
import { defineModule } from '../types';

/**
 * Prevendita soci (29-12-2026): fino alla data indicata i biglietti online li compra solo chi è socio
 * in regola con la quota dell'anno, con la sua email. Dopo quella data la vendita è per tutti.
 * Cassa, inviti e ordini dall'admin non cambiano.
 */
export const memberPresale = defineModule({
  key: 'member-presale',
  name: 'Prevendita soci',
  description: 'Per qualche giorno i biglietti online sono riservati ai soci in regola: comprano con la loro email, poi la vendita si apre a tutti.',
  settingsSchema: z.object({
    /** Giorno (AAAA-MM-GG) e ora (HH:MM, ora italiana) da cui tutti possono comprare. Vuoto = prevendita spenta. */
    publicFrom: z
      .string()
      .trim()
      .regex(/^(\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?)?$/, 'Scrivi la data come 2027-05-10 o 2027-05-10 18:00.')
      .default(''),
  }),
  settingsLabels: {
    publicFrom: { label: 'Vendita aperta a tutti dal', help: 'Esempio: 2027-05-10 18:00 (ora italiana). Prima di allora comprano online solo i soci in regola. Vuoto = nessuna prevendita.' },
  },
});
export type MemberPresaleSettings = z.output<typeof memberPresale.settingsSchema>;
