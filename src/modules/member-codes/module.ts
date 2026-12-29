import { z } from 'zod';
import { defineModule } from '../types';

/**
 * Codici soci (29-12-2026): per l'edizione si crea un codice personale per ogni socio in regola con la
 * quota, valido una volta, su un solo biglietto e solo con l'email del socio. Lo sconto si sceglie
 * qui; finché vale 0 i codici non si creano. Le email partono solo dal pulsante.
 */
export const memberCodes = defineModule({
  key: 'member-codes',
  name: 'Codici soci',
  description: 'Un codice sconto personale per ogni socio in regola: un solo uso, un solo biglietto, valido solo con la sua email.',
  settingsSchema: z.object({
    kind: z.enum(['percent', 'fixed']).default('percent'),
    /** Percentuale (1–100) o importo in euro. 0 = sconto non ancora deciso: nessun codice. */
    value: z.coerce.number().min(0).max(1000).default(0),
  }),
  settingsLabels: {
    kind: { label: 'Tipo di sconto', help: 'percent = percentuale, fixed = euro' },
    value: { label: 'Valore dello sconto', help: 'Percentuale (es. 20) o euro (es. 3). Con 0 i codici non si creano.' },
  },
  admin: { nav: { label: 'Codici soci', icon: 'ticket', permission: 'catalog.edit' } },
});
export type MemberCodesSettings = z.output<typeof memberCodes.settingsSchema>;
