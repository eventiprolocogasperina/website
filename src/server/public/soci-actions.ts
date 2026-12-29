'use server';

import { applyForMembership, requestWithdrawal, sendAccessLink, updateOwnContacts, type ApplyInput, type ContactsInput } from '@/server/domain/soci';
import type { z } from 'zod';
import { runPublic } from './run-public';

/** Domanda d'iscrizione: 5 tentativi per IP ogni 15 minuti. Restituisce il link per pagare o l'area soci. */
export async function applyMembershipAction(input: ApplyInput) {
  return runPublic('soci-domanda', 5, async () => {
    const r = await applyForMembership(input);
    return { token: r.token, cash: !!r.cash };
  });
}

/** Link all'area soci per email: risposta sempre uguale. */
export async function memberLinkAction(email: string) {
  return runPublic('soci-link', 5, () => sendAccessLink(email));
}

export async function updateContactsAction(token: string, input: z.input<typeof ContactsInput>) {
  return runPublic('soci-contatti', 10, () => updateOwnContacts(token, input));
}

export async function requestWithdrawalAction(token: string) {
  return runPublic('soci-recesso', 3, () => requestWithdrawal(token));
}
