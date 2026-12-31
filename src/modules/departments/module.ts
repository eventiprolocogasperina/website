import { z } from 'zod';
import { defineModule } from '../types';

/** Frasi che il TV Pronti fa girare durante l'attesa (una per riga), modificabili in Impostazioni › Moduli. */
export const DEFAULT_WAITING_PHRASES = [
  'La griglia è accesa: il tuo ordine sta arrivando 🔥',
  'Grazie! Ogni contributo sostiene le feste di Gasperina 💛',
  'Tieni a portata di mano lo scontrino con il numero 🎟️',
  'Il tuo numero compare qui appena è pronto 👀',
  'Fatto con cura dai volontari della Pro Loco 🙌',
  'Nel frattempo, un sorriso al vicino di fila 😊',
  'Diventa socio della Pro Loco: chiedi in cassa 🤝',
].join('\n');

/** Reparti e comande della cassa (oggi enableDepartments): schermo reparto, eliminacode e schermo "Pronti" in /cassa (prompt 14). */
export const departments = defineModule({
  key: 'departments',
  name: 'Reparti e comande',
  description: 'Reparti della cassa, comande stampate, schermo cucina ed eliminacode.',
  settingsSchema: z.object({
    printTickets: z.boolean().default(false),
    kitchenScreen: z.boolean().default(true),
    readyScreen: z.boolean().default(false),
    callSound: z.boolean().default(true),
    callVoice: z.boolean().default(false),
    waitingPhrases: z.string().max(3000).default(DEFAULT_WAITING_PHRASES),
  }),
  settingsLabels: {
    printTickets: { label: 'Stampa le comande' },
    kitchenScreen: { label: 'Schermo cucina' },
    readyScreen: { label: 'Schermo “Pronti” pubblico', help: 'Una pagina senza accesso che mostra solo i numeri chiamati, da aprire su un televisore.' },
    callSound: { label: 'Suono a ogni chiamata', help: 'Il TV suona quando compare un numero nuovo o richiamato.' },
    callVoice: { label: 'Voce a ogni chiamata', help: 'Il TV legge il numero ad alta voce («Numero 42»).' },
    waitingPhrases: { label: 'Frasi durante l’attesa', help: 'Una per riga: il TV le fa girare con un’animazione mentre si aspetta. Lascia vuoto per non mostrarne.' },
  },
  pos: { actions: [{ key: 'send-to-department', label: 'Manda in cucina' }] },
});
