import { z } from 'zod';
import { defineModule } from '../types';

/**
 * Lista d'attesa (§9, stato `sold_out`): quando l'edizione o una sua data è esaurita, la pagina
 * d'acquisto raccoglie nome, email, telefono e numero di persone. Lo staff vede l'elenco nell'admin e
 * contatta le persone a mano: il sito non manda email (decisione di Niccolo, 27-12-2026).
 */
export const waitlist = defineModule({
  key: 'waitlist',
  name: 'Lista d’attesa',
  description: 'Quando l’evento o una data è esaurita, le persone si iscrivono dalla pagina d’acquisto. Le contatti tu, il sito non manda email.',
  settingsSchema: z.object({
    maxPeople: z.coerce.number().int().min(1).max(50).default(10),
    intro: z.string().trim().max(400).default('Lasciaci i tuoi contatti: se si libera un posto ti chiamiamo o ti scriviamo noi, in ordine di iscrizione.'),
  }),
  settingsLabels: {
    maxPeople: { label: 'Persone al massimo per iscrizione' },
    intro: { label: 'Testo sopra il modulo', help: 'Compare sulla pagina d’acquisto quando è esaurito.' },
  },
  admin: { nav: { label: 'Lista d’attesa', icon: 'hourglass', permission: 'orders.read' } },
  tables: ['mod_waitlist_entries'],
});
export type WaitlistSettings = z.output<typeof waitlist.settingsSchema>;
