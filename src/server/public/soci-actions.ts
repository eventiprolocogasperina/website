'use server';

import { cookies } from 'next/headers';
import { DomainError } from '@/server/domain/errors';
import {
  familyByEmail,
  replyToMeeting,
  requestLoginCode,
  saveVolunteer,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  updatePrefs,
  verifyLoginCode,
  type ReplyInput,
  type VolunteerInput,
} from '@/server/domain/soci/area';
import { applyForMembership, confirmGuardian, requestWithdrawal, sendAccessLink, updateOwnContacts, type ApplyInput, type ContactsInput } from '@/server/domain/soci';
import type { z } from 'zod';
import { runPublic } from './run-public';

/** Domanda d'iscrizione: 5 tentativi per IP ogni 15 minuti. Restituisce il link per pagare o l'area soci. */
export async function applyMembershipAction(input: ApplyInput) {
  return runPublic('soci-domanda', 5, async () => {
    const r = await applyForMembership(input);
    return { token: r.token, cash: !!r.cash, guardian: !!r.guardian };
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

// ─── Seconda parte dell'area soci ─────────────────────────────────────────────



export async function requestLoginCodeAction(email: string) {
  return runPublic('soci-codice', 5, () => requestLoginCode(email));
}

/** Codice giusto: cookie di 30 giorni ("resta collegato") e link all'area del primo socio della famiglia. */
export async function verifyLoginCodeAction(email: string, code: string, remember: boolean) {
  return runPublic('soci-verifica', 10, async () => {
    const session = await verifyLoginCode(email, code);
    if (!session) throw new DomainError('VALIDATION', { message: 'Codice errato o scaduto. Controlla l’email o chiedine un altro.' });
    (await cookies()).set(SESSION_COOKIE, session, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/soci', ...(remember ? { maxAge: SESSION_MAX_AGE } : {}) });
    const family = await familyByEmail(email.trim().toLowerCase());
    return { token: family[0]?.token ?? null };
  });
}

export async function logoutMemberAction() {
  (await cookies()).delete({ name: SESSION_COOKIE, path: '/soci' });
  return { ok: true as const };
}

export async function replyMeetingAction(token: string, input: z.input<typeof ReplyInput>) {
  return runPublic('soci-assemblea', 10, () => replyToMeeting(token, input));
}

export async function saveVolunteerAction(token: string, input: z.input<typeof VolunteerInput>) {
  return runPublic('soci-volontari', 15, () => saveVolunteer(token, input));
}

export async function updatePrefsAction(token: string, input: { notifyEmail: boolean; notifyWhatsapp: boolean }) {
  return runPublic('soci-preferenze', 10, () => updatePrefs(token, input));
}

export async function confirmGuardianAction(guardianToken: string) {
  return runPublic('soci-genitore', 10, () => confirmGuardian(guardianToken));
}

/**
 * Codice fiscale calcolato dai dati della domanda (anche dall'admin): non salva nulla.
 * 30 calcoli per IP ogni 15 minuti.
 */
export async function taxCodeAction(input: { firstName: string; lastName: string; birthDate: string; birthPlace: string; birthProvince?: string | null; sex: 'M' | 'F' }) {
  return runPublic('soci-cf', 30, async () => {
    const { placeCode } = await import('@/lib/soci/belfiore');
    const { computeTaxCode } = await import('@/lib/soci/tax-code');
    const place = placeCode(String(input.birthPlace ?? '').slice(0, 80), String(input.birthProvince ?? '').slice(0, 4), String(input.birthDate ?? ''));
    if (!place) throw new DomainError('VALIDATION', { message: 'Non trovo il luogo di nascita: controlla il nome e la provincia (EE per l’estero), oppure scrivi il codice a mano.' });
    const code = computeTaxCode({ firstName: String(input.firstName ?? '').slice(0, 80), lastName: String(input.lastName ?? '').slice(0, 80), birthDate: String(input.birthDate ?? ''), sex: input.sex === 'F' ? 'F' : 'M', placeCode: place });
    if (!code) throw new DomainError('VALIDATION', { message: 'Servono nome, cognome, data e luogo di nascita.' });
    return { code };
  });
}
