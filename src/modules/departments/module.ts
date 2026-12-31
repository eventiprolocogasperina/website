import { z } from 'zod';
import { defineModule } from '../types';

/** Reparti e comande della cassa (oggi enableDepartments): schermo reparto, eliminacode e schermo "Pronti" in /cassa (prompt 14). */
export const departments = defineModule({
  key: 'departments',
  name: 'Reparti e comande',
  description: 'Reparti della cassa, comande stampate, schermo cucina ed eliminacode.',
  settingsSchema: z.object({
    printTickets: z.boolean().default(false),
    kitchenScreen: z.boolean().default(true),
    readyScreen: z.boolean().default(false),
    simpleQueue: z.boolean().default(false),
    callSound: z.boolean().default(true),
    callVoice: z.boolean().default(false),
  }),
  settingsLabels: {
    printTickets: { label: 'Stampa le comande' },
    kitchenScreen: { label: 'Schermo cucina' },
    readyScreen: { label: 'Schermo “Pronti” pubblico', help: 'Una pagina senza accesso che mostra solo i numeri chiamati, da aprire su un televisore.' },
    simpleQueue: { label: 'Eliminacode semplice', help: 'Sul tablet del reparto solo due colonne, In attesa e Chiamati, con il tasto Chiama.' },
    callSound: { label: 'Suono a ogni chiamata', help: 'Il TV suona quando compare un numero nuovo o richiamato.' },
    callVoice: { label: 'Voce a ogni chiamata', help: 'Il TV legge il numero ad alta voce («Numero 42»).' },
  },
  pos: { actions: [{ key: 'send-to-department', label: 'Manda in cucina' }] },
});
