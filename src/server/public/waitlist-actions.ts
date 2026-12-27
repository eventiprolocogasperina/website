'use server';

import { joinWaitlist, type JoinWaitlistInput } from '@/modules/waitlist/server';
import { runPublic } from './run-public';

/** Iscrizione alla lista d'attesa dalla pagina d'acquisto: 5 tentativi per IP ogni 15 minuti. Nessuna email. */
export async function joinWaitlistAction(input: JoinWaitlistInput) {
  return runPublic('lista-attesa', 5, () => joinWaitlist(input));
}
