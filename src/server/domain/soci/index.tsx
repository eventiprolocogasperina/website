import 'server-only';
import { renderToBuffer } from '@react-pdf/renderer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { TIME_ZONE } from '@/lib/dates';
import { generateSubscriptionPDF } from '@/lib/generatePDF';
import { formatMoney } from '@/lib/money';
import { ReceiptPdf } from '@/lib/receipts/ReceiptPdf';
import { formatReceiptNumber, romeYear, stampLine, type ReceiptView } from '@/lib/receipts/receipt';
import {
  feeAmounts,
  feeCodePrefix,
  feeYearFor,
  currentYear,
  FEE_METHOD_LABELS,
  isPersonalTaxCode,
  type FeeStatus,
  type MemberStatus,
  type MemberType,
} from '@/lib/soci/rules';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb, withTransaction, type Tx } from '@/server/db/client';
import { associationMembers, customers, discountsV2, editions, membershipFees, ordersV2, receiptCounters } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { sendLoggedEmail } from '@/server/domain/email-templates/log';
import { DomainError } from '@/server/domain/errors';
import { publish } from '@/server/domain/events';
import { randomCode, randomToken } from '@/server/domain/orders/code';
import { getSettings } from '@/server/domain/settings';
import { pdfImage } from '@/server/email/pdf-image';
import { actionEmail, siteUrl } from '@/server/email/send';
import { log } from '@/server/log';

/*
 * Area soci (29-12-2026). Domanda dal sito con la quota pagata subito (scelta di Niccolo), ammissione
 * o rifiuto del Consiglio direttivo in admin (art. 23 CTS), libro soci, rinnovi, area personale con
 * link via email. I dati personali restano qui e in admin: nel registro attività e negli eventi solo
 * ID, codici e importi (§18.11).
 */

const ASSOCIATION_INBOX = 'iscrizioni@prolocogasperina.it';
type Db = Tx | ReturnType<typeof getDb>;

function assertManage(ctx: Ctx) {
  if (!can(ctx, 'members.manage')) throw new DomainError('FORBIDDEN');
}

const text = (max: number, msg = 'Campo obbligatorio.') => z.string().trim().min(1, msg).max(max);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

const PersonFields = z.object({
  firstName: text(80, 'Scrivi il nome.'),
  lastName: text(80, 'Scrivi il cognome.'),
  birthPlace: text(80, 'Scrivi il luogo di nascita.'),
  birthProvince: optional(4),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Scrivi la data di nascita.'),
  taxCode: z
    .string()
    .trim()
    .toUpperCase()
    .refine(isPersonalTaxCode, 'Codice fiscale non valido.'),
  city: text(80, 'Scrivi il comune di residenza.'),
  province: optional(4),
  postalCode: optional(10),
  address: text(120, 'Scrivi l’indirizzo.'),
  streetNumber: optional(10),
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^\+?[\d\s./-]{6,}$/, 'Scrivi un numero di telefono valido.'),
  email: z.string().trim().toLowerCase().max(200).email('Scrivi un indirizzo email valido.'),
  memberType: z.enum(['ordinario', 'sostenitore']),
  wantsPaperCard: z.boolean().default(false),
});

export const ApplyInput = PersonFields.extend({
  extraEuro: z.coerce.number().min(0).max(1000).nullish(),
  /** Online con carta, oppure in contanti alla segreteria (la quota la segna pagata l'admin). */
  payment: z.enum(['online', 'cash']).default('online'),
  statute: z.literal(true, { error: 'Serve l’accettazione dello statuto.' }),
  privacy: z.literal(true, { error: 'Serve il consenso al trattamento dei dati.' }),
  /** Minorenne: chi ha la responsabilità genitoriale conferma la domanda dalla sua email (art. 3.9). */
  guardianName: z.string().trim().max(120).nullish(),
  guardianEmail: z.string().trim().toLowerCase().max(200).email('Scrivi l’email del genitore.').nullish().or(z.literal('')),
  /** Campo nascosto anti-bot. */
  website: z.string().max(0).optional(),
});
export type ApplyInput = z.input<typeof ApplyInput>;

export type PaymentStart = { token: string; code: string; totalCents: number; cash?: boolean; guardian?: boolean };

/** Minorenne alla data `now` (data di nascita AAAA-MM-GG). */
export function isMinor(birthDate: string, now = new Date()): boolean {
  const [y, m, d] = birthDate.split('-').map(Number);
  const today = now.toISOString().slice(0, 10);
  return `${String(y + 18).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` > today;
}

function newFeeCode(year: number) {
  return `${feeCodePrefix(year)}-${randomCode(4)}`;
}

const isUnique = (error: unknown, name: string) => {
  const e = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  return (e?.code ?? e?.cause?.code) === '23505' && (e?.constraint ?? e?.cause?.constraint) === name;
};

async function insertFee(tx: Tx, values: { memberId: string; year: number; baseCents: number; extraCents: number; totalCents: number }) {
  for (let attempt = 0; ; attempt++) {
    const code = newFeeCode(values.year);
    try {
      const [row] = await tx.insert(membershipFees).values({ ...values, code }).returning();
      return row;
    } catch (error) {
      if (isUnique(error, 'membership_fees_code_uq') && attempt < 3) continue;
      throw error;
    }
  }
}

/**
 * Domanda d'iscrizione dal sito: salva la persona come "quota da pagare" e prepara la quota da
 * pagare con Nexi. Se la stessa persona riprova prima di pagare, aggiorna i dati e riusa la quota.
 * La domanda diventa "da valutare" solo quando arriva il pagamento.
 */
export async function applyForMembership(input: ApplyInput, now = new Date()): Promise<PaymentStart> {
  const data = ApplyInput.parse(input);
  if (data.website) throw new DomainError('VALIDATION');
  const amounts = feeAmounts(data.memberType, data.extraEuro);
  const year = feeYearFor(now);
  const minor = isMinor(data.birthDate, now);
  if (minor && (!data.guardianName || data.guardianName.length < 3)) throw new DomainError('VALIDATION', { message: 'Per chi ha meno di 18 anni scrivi nome e cognome del genitore.' });
  if (minor && !data.guardianEmail) throw new DomainError('VALIDATION', { message: 'Per chi ha meno di 18 anni scrivi l’email del genitore: confermerà lui la domanda.' });
  if (minor && data.guardianEmail === data.email) throw new DomainError('VALIDATION', { message: 'L’email del genitore dev’essere diversa da quella del ragazzo.' });
  const person = {
    firstName: data.firstName,
    lastName: data.lastName,
    birthPlace: data.birthPlace,
    birthProvince: data.birthProvince?.toUpperCase() ?? null,
    birthDate: data.birthDate,
    taxCode: data.taxCode,
    city: data.city,
    province: data.province?.toUpperCase() ?? null,
    postalCode: data.postalCode,
    address: data.address,
    streetNumber: data.streetNumber,
    phone: data.phone,
    email: data.email,
    memberType: data.memberType,
    wantsPaperCard: data.wantsPaperCard,
    statuteAcceptedAt: now,
    privacyAcceptedAt: now,
    guardianName: minor ? data.guardianName! : null,
    guardianEmail: minor ? (data.guardianEmail as string) : null,
  };
  try {
    const started: PaymentStart = await withTransaction(async (tx) => {
      const [open] = await tx
        .select()
        .from(associationMembers)
        .where(and(eq(associationMembers.taxCode, data.taxCode), inArray(associationMembers.status, ['awaiting_payment', 'applied', 'admitted'])))
        .for('update');
      if (open && open.status !== 'awaiting_payment') {
        throw new DomainError('CONFLICT', {
          message: 'Per questo codice fiscale c’è già una domanda o un’iscrizione. Entra nell’area soci con la tua email oppure scrivici.',
        });
      }
      // Art. 5.2 dello statuto: l'escluso non ripresenta domanda, salvo permesso dato in Admin › Soci.
      if (!open) {
        const [excluded] = await tx
          .select({ canReapply: associationMembers.canReapply })
          .from(associationMembers)
          .where(and(eq(associationMembers.taxCode, data.taxCode), eq(associationMembers.status, 'excluded')))
          .orderBy(desc(associationMembers.endedAt))
          .limit(1);
        if (excluded && !excluded.canReapply)
          throw new DomainError('CONFLICT', { message: 'Per questo codice fiscale non è possibile ripresentare la domanda online. Scrivi a iscrizioni@prolocogasperina.it.' });
      }
      let memberId: string;
      let token: string;
      // Il genitore conferma una volta; se cambia la sua email serve una nuova conferma.
      const sameGuardian = open && minor && open.guardianEmail === person.guardianEmail && open.guardianConfirmedAt;
      const guardian = minor ? (sameGuardian ? { guardianToken: open!.guardianToken, guardianConfirmedAt: open!.guardianConfirmedAt } : { guardianToken: randomToken(), guardianConfirmedAt: null }) : { guardianToken: null, guardianConfirmedAt: null };
      if (open) {
        await tx.update(associationMembers).set({ ...person, ...guardian, appliedAt: now, updatedAt: now }).where(eq(associationMembers.id, open.id));
        memberId = open.id;
        token = open.accessToken;
      } else {
        token = randomToken();
        const [row] = await tx.insert(associationMembers).values({ ...person, ...guardian, accessToken: token, appliedAt: now }).returning({ id: associationMembers.id });
        memberId = row.id;
      }
      const [pending] = await tx
        .select()
        .from(membershipFees)
        .where(and(eq(membershipFees.memberId, memberId), eq(membershipFees.status, 'pending')));
      let fee: typeof pending | undefined = pending;
      if (fee && (fee.year !== year || fee.totalCents !== amounts.totalCents)) {
        await tx.update(membershipFees).set({ status: 'cancelled', updatedAt: now }).where(eq(membershipFees.id, fee.id));
        fee = undefined;
      }
      if (!fee) fee = await insertFee(tx, { memberId, year, ...amounts });
      return {
        token,
        code: fee.code,
        totalCents: fee.totalCents,
        cash: data.payment === 'cash',
        guardian: minor && !guardian.guardianConfirmedAt,
        guardianToken: guardian.guardianToken,
      } as PaymentStart & { guardianToken: string | null };
    });
    const { guardianToken, ...result } = started as PaymentStart & { guardianToken: string | null };
    if (result.guardian && guardianToken) await askGuardian(guardianToken, person.guardianEmail!, person.guardianName!, data.firstName, data.lastName);
    else if (result.cash) await afterCashApplication(result, data.email, data.firstName);
    return result;
  } catch (error) {
    if (isUnique(error, 'association_members_tax_code_open_uq')) throw new DomainError('CONFLICT', { message: 'Domanda già inviata: ricarica la pagina.' });
    throw error;
  }
}

/** Domanda con quota in contanti: resta "quota da pagare" finché la segreteria non la segna incassata. */
async function afterCashApplication(started: PaymentStart, email: string, firstName: string) {
  await publish([{ type: 'membership.cash_application', code: started.code, totalCents: started.totalCents }]);
  try {
    await sendLoggedEmail(
      actionEmail({
        sender: 'iscrizioni',
        to: email,
        subject: 'Domanda d’iscrizione registrata',
        intro: `Ciao ${firstName}, abbiamo registrato la tua domanda d’iscrizione. Per completarla versa la quota in contanti alla segreteria della Pro Loco: dopo il pagamento il Consiglio direttivo valuterà la domanda.`,
        details: [['Codice', started.code], ['Quota da versare', formatMoney(started.totalCents)]],
        button: 'Apri la tua area soci',
        url: `${siteUrl()}/soci/${started.token}`,
        outro: 'Dall’area soci puoi anche pagare online con carta, se preferisci.',
      }),
      { templateKey: 'membership.cash_application' },
    );
  } catch (error) {
    log.error('Email della domanda socio non inviata', { code: started.code, error });
  }
}

/** Quota da pagare dall'area soci: la domanda non ancora pagata, o il rinnovo di un socio. */
/** Email al genitore con il link per confermare la domanda del minorenne. */
async function askGuardian(guardianToken: string, to: string, guardianName: string, firstName: string, lastName: string) {
  try {
    await sendLoggedEmail(
      actionEmail({
        sender: 'iscrizioni',
        to,
        subject: `Conferma l’iscrizione di ${firstName} alla Pro Loco`,
        intro: `Gentile ${guardianName}, è stata inviata una domanda d’iscrizione alla Pro Loco Gasperina APS per ${firstName} ${lastName}, che ha meno di 18 anni. Per lo statuto (art. 3.9) la domanda la sottoscrive chi ha la responsabilità genitoriale: se sei d’accordo, confermala dal pulsante.`,
        button: 'Confermo la domanda',
        url: `${siteUrl()}/iscriviti/conferma/${guardianToken}`,
        outro: 'Se non ne sai nulla, ignora questa email: senza conferma la domanda non va avanti.',
      }),
      { templateKey: 'membership.guardian_request' },
    );
  } catch (error) {
    log.error('Email al genitore per la domanda socio non inviata', { error });
  }
}

export type GuardianView = { name: string; minorName: string; confirmed: boolean };

export async function guardianRequest(guardianToken: string): Promise<GuardianView | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(guardianToken)) return null;
  const [m] = await getDb().select().from(associationMembers).where(eq(associationMembers.guardianToken, guardianToken));
  if (!m || !['awaiting_payment', 'applied', 'admitted'].includes(m.status)) return null;
  return { name: m.guardianName ?? '', minorName: `${m.firstName} ${m.lastName}`, confirmed: !!m.guardianConfirmedAt };
}

/** Il genitore conferma: la domanda può essere pagata (carta) o incassata e valutata. */
export async function confirmGuardian(guardianToken: string, now = new Date()): Promise<void> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(guardianToken)) throw new DomainError('NOT_FOUND');
  const [m] = await getDb().select().from(associationMembers).where(eq(associationMembers.guardianToken, guardianToken));
  if (!m || !['awaiting_payment', 'applied', 'admitted'].includes(m.status)) throw new DomainError('NOT_FOUND');
  if (m.guardianConfirmedAt) return;
  await getDb().update(associationMembers).set({ guardianConfirmedAt: now, updatedAt: now }).where(eq(associationMembers.id, m.id));
  await audit(getDb(), null, 'membership.guardian_confirmed', { entityType: 'member', entityId: m.id });
  const [fee] = await getDb().select().from(membershipFees).where(and(eq(membershipFees.memberId, m.id), eq(membershipFees.status, 'pending')));
  const to = [...new Set([m.email, m.guardianEmail].filter(Boolean) as string[])];
  for (const addr of to) {
    await sendLoggedEmail(
      actionEmail({
        sender: 'iscrizioni',
        to: addr,
        subject: 'Domanda d’iscrizione confermata dal genitore',
        intro: `La domanda di ${m.firstName} ${m.lastName} è confermata. ${fee ? 'Ora si può versare la quota: con carta dall’area soci, oppure in contanti alla segreteria. Dopo il pagamento il Consiglio direttivo valuterà la domanda.' : 'Il Consiglio direttivo la valuterà a breve.'}`,
        ...(fee ? { details: [['Codice', fee.code], ['Quota', formatMoney(fee.totalCents)]] as Array<[string, string]> } : {}),
        button: 'Apri l’area soci',
        url: `${siteUrl()}/soci/${m.accessToken}`,
        outro: 'Per qualsiasi domanda rispondi a questa email.',
      }),
      { templateKey: 'membership.guardian_confirmed' },
    );
  }
}

/** Il Consiglio consente (o no) a un escluso di ripresentare domanda (art. 5.2). */
export async function setCanReapply(ctx: Ctx, input: { id: string; allowed: boolean }): Promise<void> {
  assertManage(ctx);
  const data = z.object({ id: z.uuid(), allowed: z.boolean() }).parse(input);
  const [m] = await getDb().update(associationMembers).set({ canReapply: data.allowed, updatedAt: new Date() }).where(and(eq(associationMembers.id, data.id), eq(associationMembers.status, 'excluded'))).returning({ id: associationMembers.id });
  if (!m) throw new DomainError('CONFLICT', { message: 'Il permesso vale solo per un socio escluso.' });
  await audit(getDb(), ctx, 'membership.reapply_set', { entityType: 'member', entityId: m.id, after: { allowed: data.allowed } });
}

const needsGuardian = (m: { birthDate: string; guardianEmail: string | null; guardianConfirmedAt: Date | null }, now = new Date()) => !!m.guardianEmail && !m.guardianConfirmedAt && isMinor(m.birthDate, now);

export async function startFeePayment(token: string, now = new Date()): Promise<PaymentStart> {
  return withTransaction(async (tx) => {
    const [m] = await tx.select().from(associationMembers).where(eq(associationMembers.accessToken, token)).for('update');
    if (!m) throw new DomainError('NOT_FOUND');
    const [pending] = await tx.select().from(membershipFees).where(and(eq(membershipFees.memberId, m.id), eq(membershipFees.status, 'pending')));
    if (m.status === 'awaiting_payment') {
      if (needsGuardian(m, now)) throw new DomainError('CONFLICT', { message: 'Prima serve la conferma del genitore.' });
      if (!pending) throw new DomainError('CONFLICT', { message: 'Compila di nuovo la domanda d’iscrizione.' });
      return { token, code: pending.code, totalCents: pending.totalCents };
    }
    if (m.status !== 'admitted') throw new DomainError('CONFLICT', { message: 'Il rinnovo è possibile solo per i soci.' });
    const year = feeYearFor(now);
    if (pending?.year === year) return { token, code: pending.code, totalCents: pending.totalCents };
    const [done] = await tx
      .select({ id: membershipFees.id })
      .from(membershipFees)
      .where(and(eq(membershipFees.memberId, m.id), eq(membershipFees.year, year), inArray(membershipFees.status, ['paid', 'refund_due'])));
    if (done) throw new DomainError('CONFLICT', { message: `La quota ${year} è già pagata.` });
    if (pending) await tx.update(membershipFees).set({ status: 'cancelled', updatedAt: now }).where(eq(membershipFees.id, pending.id));
    const fee = await insertFee(tx, { memberId: m.id, year, ...feeAmounts(m.memberType as MemberType, 0) });
    return { token, code: fee.code, totalCents: fee.totalCents };
  });
}

/** Assegna il numero di ricevuta (stessa numerazione annuale dei contributi). */
async function assignReceipt(tx: Tx, feeId: string, paidAt: Date) {
  const year = romeYear(paidAt);
  const [counter] = await tx
    .insert(receiptCounters)
    .values({ year, value: 1 })
    .onConflictDoUpdate({ target: receiptCounters.year, set: { value: sql`${receiptCounters.value} + 1`, updatedAt: new Date() } })
    .returning({ value: receiptCounters.value });
  await tx.update(membershipFees).set({ receiptYear: year, receiptNumber: counter.value }).where(eq(membershipFees.id, feeId));
}

type PaidEffect = { firstPayment: boolean; memberId: string; feeId: string; code: string; totalCents: number; becameApplication: boolean };

/** Segna la quota pagata (idempotente) e porta la domanda a "da valutare". Dentro una transazione. */
async function markFeePaid(tx: Tx, fee: typeof membershipFees.$inferSelect, payment: { method: string; providerRef: string | null; raw: Record<string, unknown> | null; at: Date }): Promise<PaidEffect> {
  const base = { memberId: fee.memberId, feeId: fee.id, code: fee.code, totalCents: fee.totalCents };
  if (fee.status === 'paid' || fee.status === 'refund_due' || fee.status === 'refunded') return { ...base, firstPayment: false, becameApplication: false };
  if (fee.status === 'cancelled') {
    // Pagata una quota sostituita da un'altra (es. due schede aperte): i soldi ci sono, va visto a mano.
    log.error('Quota socio pagata dopo l’annullo', { code: fee.code });
  }
  await tx
    .update(membershipFees)
    .set({ status: 'paid', method: payment.method, providerRef: payment.providerRef, raw: payment.raw, paidAt: payment.at, updatedAt: payment.at })
    .where(eq(membershipFees.id, fee.id));
  await assignReceipt(tx, fee.id, payment.at);
  const [m] = await tx.select({ status: associationMembers.status }).from(associationMembers).where(eq(associationMembers.id, fee.memberId)).for('update');
  const becameApplication = m?.status === 'awaiting_payment';
  if (becameApplication) await tx.update(associationMembers).set({ status: 'applied', updatedAt: payment.at }).where(eq(associationMembers.id, fee.memberId));
  await audit(tx, null, 'membership.fee_paid', { entityType: 'membership_fee', entityId: fee.id, after: { code: fee.code, totalCents: fee.totalCents, method: payment.method } });
  return { ...base, firstPayment: true, becameApplication };
}

export type FeeResult = { token: string; outcome: 'succeeded' | 'failed' | 'cancelled' | 'pending' | 'amount_mismatch' };

/**
 * Esito Nexi di una quota (chiamato da processResult quando il codTrans è di una quota).
 * Importo diverso dalla quota: resta da pagare e parte un allarme.
 */
export async function processFeeResult(
  code: string,
  outcome: 'succeeded' | 'failed' | 'cancelled' | 'pending',
  paidCents: number,
  currency: string | undefined,
  providerRef: string,
  raw: Record<string, unknown>,
  now = new Date(),
): Promise<FeeResult | null> {
  const [fee] = await getDb().select().from(membershipFees).where(eq(membershipFees.code, code));
  if (!fee) return null;
  const [member] = await getDb().select({ token: associationMembers.accessToken }).from(associationMembers).where(eq(associationMembers.id, fee.memberId));
  const token = member.token;
  if (outcome !== 'succeeded') return { token, outcome };
  if (currency !== 'EUR' || paidCents !== fee.totalCents) {
    log.error('Quota socio pagata con un importo diverso', { code, paidCents, totalCents: fee.totalCents });
    return { token, outcome: 'amount_mismatch' };
  }
  const effect = await withTransaction(async (tx) => {
    const [locked] = await tx.select().from(membershipFees).where(eq(membershipFees.id, fee.id)).for('update');
    return markFeePaid(tx, locked, { method: 'nexi', providerRef, raw, at: now });
  });
  if (effect.firstPayment) await afterPayment(effect);
  return { token, outcome: 'succeeded' };
}

/** Dopo il pagamento: conferma al socio, domanda all'associazione (con il PDF di sempre), avviso Telegram. */
async function afterPayment(effect: PaidEffect) {
  await publish([{ type: 'membership.fee_paid', feeId: effect.feeId, code: effect.code, totalCents: effect.totalCents, application: effect.becameApplication }]);
  const [m] = await getDb().select().from(associationMembers).where(eq(associationMembers.id, effect.memberId));
  if (!m) return;
  const [fee] = await getDb().select().from(membershipFees).where(eq(membershipFees.id, effect.feeId));
  const area = `${siteUrl()}/soci/${m.accessToken}`;
  try {
    if (effect.becameApplication) {
      await sendLoggedEmail(
        actionEmail({
          sender: 'iscrizioni',
          to: m.email,
          subject: 'Domanda d’iscrizione ricevuta',
          intro: `Ciao ${m.firstName}, abbiamo ricevuto la tua domanda d’iscrizione alla Pro Loco Gasperina e la quota di ${formatMoney(fee.totalCents)} per il ${fee.year}. Il Consiglio direttivo la valuterà a breve: ti scriveremo l’esito. Se la domanda non venisse accolta, la quota ti verrà restituita.`,
          button: 'Apri la tua area soci',
          url: area,
          outro: 'Nell’area soci trovi lo stato della domanda e la ricevuta della quota. Conserva questa email: il link è personale.',
        }),
        { templateKey: 'membership.application' },
      );
      const pdf = generateSubscriptionPDF({
        nome: m.firstName,
        cognome: m.lastName,
        luogoNascita: m.birthPlace,
        provNascita: m.birthProvince ?? '',
        dataNascita: m.birthDate,
        residenza: m.city,
        provResidenza: m.province ?? '',
        cap: m.postalCode ?? '',
        indirizzo: m.address,
        civico: m.streetNumber ?? '',
        codiceFiscale: m.taxCode,
        cellulare: m.phone,
        email: m.email,
        tipoSocio: m.memberType,
        quotaSostenitore: fee.extraCents ? String(fee.extraCents / 100) : '',
      });
      const notice = actionEmail({
        sender: 'iscrizioni',
        to: ASSOCIATION_INBOX,
        subject: `Nuova domanda d’iscrizione ${fee.code}`,
        intro: `${m.firstName} ${m.lastName} ha chiesto l’iscrizione come socio ${m.memberType} e ha pagato la quota di ${formatMoney(fee.totalCents)}. In allegato la domanda.${m.wantsPaperCard ? ' Ha chiesto anche la tessera UNPLI cartacea.' : ''}`,
        button: 'Valuta la domanda',
        url: `${siteUrl()}/admin/soci`,
        outro: 'La domanda va ammessa o respinta dal Consiglio direttivo. Se la respingi, la quota va restituita.',
      });
      await sendLoggedEmail({ ...notice, attachments: [{ filename: `domanda-${fee.code}.pdf`, content: pdf }] }, { templateKey: 'membership.application_notice' });
    } else {
      await sendLoggedEmail(
        actionEmail({
          sender: 'iscrizioni',
          to: m.email,
          subject: `Quota ${fee.year} ricevuta`,
          intro: `Grazie ${m.firstName}, abbiamo ricevuto la quota associativa di ${formatMoney(fee.totalCents)} per il ${fee.year}.`,
          button: 'Apri la tua area soci',
          url: area,
          outro: 'Nell’area soci trovi la tessera aggiornata e la ricevuta.',
        }),
        { templateKey: 'membership.renewal' },
      );
    }
  } catch (error) {
    log.error('Email della quota socio non inviata', { code: fee.code, error });
  }
}

/** Link all'area soci per email. La risposta è sempre la stessa: non dice se l'email è di un socio. */
export async function sendAccessLink(emailInput: string): Promise<void> {
  const email = z.string().trim().toLowerCase().email('Scrivi un indirizzo email valido.').max(200).parse(emailInput);
  const rows = await getDb()
    .select({ token: associationMembers.accessToken, firstName: associationMembers.firstName, lastName: associationMembers.lastName })
    .from(associationMembers)
    .where(and(eq(associationMembers.email, email), inArray(associationMembers.status, ['awaiting_payment', 'applied', 'admitted'])));
  for (const r of rows) {
    await sendLoggedEmail(
      actionEmail({
        sender: 'iscrizioni',
        to: email,
        subject: 'Il link alla tua area soci',
        intro: `Ecco il link personale all’area soci di ${r.firstName} ${r.lastName}.`,
        button: 'Apri l’area soci',
        url: `${siteUrl()}/soci/${r.token}`,
        outro: 'Se non l’hai chiesto tu, ignora questa email. Non inoltrare il link: chi lo ha vede i tuoi dati.',
      }),
      { templateKey: 'membership.access_link' },
    );
  }
}

// ─── Area del socio ───────────────────────────────────────────────────────────

export type MemberAreaView = {
  token: string;
  number: number | null;
  status: MemberStatus;
  memberType: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  city: string;
  province: string | null;
  postalCode: string | null;
  address: string;
  streetNumber: string | null;
  wantsPaperCard: boolean;
  paperCardNumber: string | null;
  /** Codice del QR della tessera (solo con un numero nel libro soci). */
  cardCode: string | null;
  admittedAt: string | null;
  endReason: string | null;
  withdrawalRequestedAt: string | null;
  /** Anno coperto dalla quota (in corso o il prossimo, se già pagato). */
  validYear: number | null;
  canRenew: boolean;
  renewYear: number;
  hasPendingApplicationFee: boolean;
  /** Email del genitore che deve ancora confermare (minorenne). */
  waitingGuardian: string | null;
  fees: Array<{ id: string; year: number; code: string; totalCents: number; status: FeeStatus; method: string | null; paidAt: string | null; receipt: string | null }>;
  codes: Array<{ code: string; edition: string; editionSlug: string; editionStatus: string; kind: 'percent' | 'fixed'; value: number; used: boolean; active: boolean }>;
  orders: Array<{ code: string; edition: string; status: string; totalCents: number; accessToken: string; createdAt: string }>;
};

export async function getMemberArea(token: string, now = new Date()): Promise<MemberAreaView | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const db = getDb();
  const [m] = await db.select().from(associationMembers).where(eq(associationMembers.accessToken, token));
  if (!m) return null;
  const [fees, codes, orders] = await Promise.all([
    db.select().from(membershipFees).where(and(eq(membershipFees.memberId, m.id), ne(membershipFees.status, 'cancelled'))).orderBy(desc(membershipFees.year), desc(membershipFees.createdAt)),
    db
      .select({ d: discountsV2, title: editions.title, slug: editions.slug, status: editions.status })
      .from(discountsV2)
      .innerJoin(editions, eq(editions.id, discountsV2.editionId))
      .where(eq(discountsV2.memberId, m.id))
      .orderBy(desc(editions.startsAt)),
    db
      .select({ code: ordersV2.code, status: ordersV2.status, totalCents: ordersV2.totalCents, accessToken: ordersV2.accessToken, createdAt: ordersV2.createdAt, edition: editions.title })
      .from(ordersV2)
      .innerJoin(customers, eq(customers.id, ordersV2.customerId))
      .innerJoin(editions, eq(editions.id, ordersV2.editionId))
      .where(and(eq(customers.email, m.email), inArray(ordersV2.status, ['paid', 'partially_refunded', 'refunded']), sql`${ordersV2.deletedAt} IS NULL`))
      .orderBy(desc(ordersV2.createdAt))
      .limit(20),
  ]);
  const paidYears = fees.filter((f) => f.status === 'paid').map((f) => f.year);
  const year = currentYear(now);
  const renewYear = feeYearFor(now);
  const validYear = paidYears.includes(renewYear) ? renewYear : paidYears.includes(year) ? year : null;
  return {
    token,
    number: m.number,
    status: m.status,
    memberType: m.memberType,
    firstName: m.firstName,
    lastName: m.lastName,
    email: m.email,
    phone: m.phone,
    city: m.city,
    province: m.province,
    postalCode: m.postalCode,
    address: m.address,
    streetNumber: m.streetNumber,
    wantsPaperCard: m.wantsPaperCard,
    paperCardNumber: m.paperCardNumber,
    cardCode: m.number !== null && m.status === 'admitted' ? cardCode(m.id) : null,
    admittedAt: m.admittedAt?.toISOString() ?? null,
    endReason: m.status === 'rejected' ? m.endReason : null,
    withdrawalRequestedAt: m.withdrawalRequestedAt?.toISOString() ?? null,
    validYear,
    canRenew: m.status === 'admitted' && !paidYears.includes(renewYear),
    renewYear,
    hasPendingApplicationFee: m.status === 'awaiting_payment' && fees.some((f) => f.status === 'pending') && !needsGuardian(m, now),
    waitingGuardian: needsGuardian(m, now) ? (m.guardianEmail ?? '') : null,
    fees: fees.map((f) => ({
      id: f.id,
      year: f.year,
      code: f.code,
      totalCents: f.totalCents,
      status: f.status,
      method: f.method,
      paidAt: f.paidAt?.toISOString() ?? null,
      receipt: f.receiptYear && f.receiptNumber ? formatReceiptNumber(f.receiptYear, f.receiptNumber) : null,
    })),
    codes: codes.map(({ d, title, slug, status }) => ({ code: d.code, edition: title, editionSlug: slug, editionStatus: status, kind: d.kind, value: d.value, used: d.usedCount > 0, active: d.active })),
    orders: orders.map((o) => ({ ...o, createdAt: o.createdAt.toISOString() })),
  };
}

export const ContactsInput = z.object({
  phone: PersonFields.shape.phone,
  city: PersonFields.shape.city,
  province: PersonFields.shape.province,
  postalCode: PersonFields.shape.postalCode,
  address: PersonFields.shape.address,
  streetNumber: PersonFields.shape.streetNumber,
});

/** Il socio aggiorna telefono e indirizzo. Nome, codice fiscale ed email li cambia la segreteria. */
export async function updateOwnContacts(token: string, input: z.input<typeof ContactsInput>): Promise<void> {
  const data = ContactsInput.parse(input);
  const [m] = await getDb()
    .update(associationMembers)
    .set({ ...data, province: data.province?.toUpperCase() ?? null, updatedAt: new Date() })
    .where(and(eq(associationMembers.accessToken, token), inArray(associationMembers.status, ['awaiting_payment', 'applied', 'admitted'])))
    .returning({ id: associationMembers.id });
  if (!m) throw new DomainError('NOT_FOUND');
  await audit(getDb(), null, 'membership.contacts_updated', { entityType: 'member', entityId: m.id });
}

/** Richiesta di recesso dall'area soci: la conferma la segreteria in admin. */
export async function requestWithdrawal(token: string): Promise<void> {
  const [m] = await getDb()
    .update(associationMembers)
    .set({ withdrawalRequestedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(associationMembers.accessToken, token), eq(associationMembers.status, 'admitted')))
    .returning({ id: associationMembers.id });
  if (!m) throw new DomainError('CONFLICT', { message: 'Il recesso si chiede solo da socio.' });
  await audit(getDb(), null, 'membership.withdrawal_requested', { entityType: 'member', entityId: m.id });
}

// ─── Ricevuta della quota ─────────────────────────────────────────────────────

async function feeReceiptView(feeId: string): Promise<ReceiptView | null> {
  const db = getDb();
  const [row] = await db.select({ fee: membershipFees, m: associationMembers }).from(membershipFees).innerJoin(associationMembers, eq(associationMembers.id, membershipFees.memberId)).where(eq(membershipFees.id, feeId));
  if (!row || !row.fee.receiptYear || !row.fee.receiptNumber || !row.fee.paidAt) return null;
  const { fee, m } = row;
  const [general, settings, logo] = await Promise.all([getSettings('general'), getSettings('receipts'), pdfImage('/img/Logo_color_sm.png')]);
  const refunded = fee.status === 'refunded';
  return {
    number: formatReceiptNumber(fee.receiptYear!, fee.receiptNumber!),
    issuedOn: new Intl.DateTimeFormat('it-IT', { timeZone: TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(fee.paidAt!),
    issuer: {
      name: general.association_name || 'Pro Loco Gasperina APS',
      taxCode: general.association_tax_code || '99330790793',
      vatNumber: settings.association_vat_number,
      address: general.association_address || 'Via Raffaele Milano SNC, 88060 Gasperina (CZ)',
      email: general.contact_email,
    },
    logo: logo || undefined,
    title: 'Ricevuta di quota associativa',
    orderCode: fee.code,
    editionTitle: `Tesseramento ${fee.year}`,
    recipient: {
      name: `${m.firstName} ${m.lastName}`,
      taxCodeLabel: `C.F. ${m.taxCode}`,
      address: [`${m.address}${m.streetNumber ? ` ${m.streetNumber}` : ''}`, [m.postalCode, m.city, m.province ? `(${m.province})` : null].filter(Boolean).join(' ')].join(', '),
      email: m.email,
    },
    lines: [
      { name: `Quota associativa ${fee.year} (socio ${m.memberType})`, quantity: 1, unitLabel: formatMoney(fee.baseCents), totalLabel: formatMoney(fee.baseCents) },
      ...(fee.extraCents > 0 ? [{ name: 'Contributo volontario del socio sostenitore', quantity: 1, unitLabel: formatMoney(fee.extraCents), totalLabel: formatMoney(fee.extraCents) }] : []),
    ],
    discountLabel: null,
    totalLabel: formatMoney(fee.totalCents),
    methods: FEE_METHOD_LABELS[fee.method ?? ''] ?? fee.method ?? '',
    refundNote: refunded ? 'Quota restituita: la domanda d’iscrizione non è stata accolta.' : null,
    legalText: `Versamento della quota associativa annuale ${fee.year} alla Pro Loco Gasperina APS.`,
    stampText: stampLine(fee.totalCents, settings.receipt_stamp_text),
  };
}

export async function feeReceiptPdf(feeId: string): Promise<{ pdf: Buffer; fileName: string } | null> {
  const view = await feeReceiptView(feeId);
  if (!view) return null;
  return { pdf: await renderToBuffer(<ReceiptPdf r={view} />), fileName: `ricevuta-${view.number.replace('/', '-')}.pdf` };
}

/** Ricevuta dal link del socio: solo le sue quote. */
export async function feeReceiptForMember(token: string, feeId: string) {
  if (!z.uuid().safeParse(feeId).success) return null;
  const [row] = await getDb()
    .select({ id: membershipFees.id })
    .from(membershipFees)
    .innerJoin(associationMembers, eq(associationMembers.id, membershipFees.memberId))
    .where(and(eq(membershipFees.id, feeId), eq(associationMembers.accessToken, token)));
  return row ? feeReceiptPdf(row.id) : null;
}

export async function feeReceiptForStaff(ctx: Ctx, feeId: string) {
  assertManage(ctx);
  return feeReceiptPdf(z.uuid().parse(feeId));
}

// ─── Admin: libro soci ────────────────────────────────────────────────────────

export type MemberRow = {
  id: string;
  number: number | null;
  status: MemberStatus;
  memberType: string;
  firstName: string;
  lastName: string;
  birthPlace: string;
  birthProvince: string | null;
  birthDate: string;
  taxCode: string;
  city: string;
  province: string | null;
  postalCode: string | null;
  address: string;
  streetNumber: string | null;
  phone: string;
  email: string;
  wantsPaperCard: boolean;
  paperCardNumber: string | null;
  appliedAt: string;
  admittedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  withdrawalRequestedAt: string | null;
  notes: string | null;
  canReapply: boolean;
  guardian: { name: string; email: string; confirmedAt: string | null } | null;
  paidYears: number[];
  fees: MemberAreaView['fees'];
};

export async function listMembers(ctx: Ctx): Promise<MemberRow[]> {
  assertManage(ctx);
  const db = getDb();
  const [members, fees] = await Promise.all([
    db.select().from(associationMembers).orderBy(sql`${associationMembers.number} ASC NULLS LAST`, desc(associationMembers.appliedAt)),
    db.select().from(membershipFees).where(ne(membershipFees.status, 'cancelled')).orderBy(desc(membershipFees.year)),
  ]);
  return members.map((m) => {
    const own = fees.filter((f) => f.memberId === m.id);
    return {
      id: m.id,
      number: m.number,
      status: m.status,
      memberType: m.memberType,
      firstName: m.firstName,
      lastName: m.lastName,
      birthPlace: m.birthPlace,
      birthProvince: m.birthProvince,
      birthDate: m.birthDate,
      taxCode: m.taxCode,
      city: m.city,
      province: m.province,
      postalCode: m.postalCode,
      address: m.address,
      streetNumber: m.streetNumber,
      phone: m.phone,
      email: m.email,
      wantsPaperCard: m.wantsPaperCard,
      paperCardNumber: m.paperCardNumber,
      appliedAt: m.appliedAt.toISOString(),
      admittedAt: m.admittedAt?.toISOString() ?? null,
      endedAt: m.endedAt?.toISOString() ?? null,
      endReason: m.endReason,
      withdrawalRequestedAt: m.withdrawalRequestedAt?.toISOString() ?? null,
      notes: m.notes,
      canReapply: m.canReapply,
      guardian: m.guardianEmail ? { name: m.guardianName ?? '', email: m.guardianEmail, confirmedAt: m.guardianConfirmedAt?.toISOString() ?? null } : null,
      paidYears: own.filter((f) => f.status === 'paid').map((f) => f.year),
      fees: own.map((f) => ({
        id: f.id,
        year: f.year,
        code: f.code,
        totalCents: f.totalCents,
        status: f.status,
        method: f.method,
        paidAt: f.paidAt?.toISOString() ?? null,
        receipt: f.receiptYear && f.receiptNumber ? formatReceiptNumber(f.receiptYear, f.receiptNumber) : null,
      })),
    };
  });
}

async function lockMember(tx: Tx, id: string) {
  const [m] = await tx.select().from(associationMembers).where(eq(associationMembers.id, z.uuid().parse(id))).for('update');
  if (!m) throw new DomainError('NOT_FOUND');
  return m;
}

/** Prossimo numero del libro soci: il lucchetto evita due numeri uguali in due ammissioni insieme. */
async function nextMemberNumber(tx: Tx): Promise<number> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('association_members.number'))`);
  const [r] = await tx.select({ max: sql<number | null>`max(${associationMembers.number})` }).from(associationMembers);
  return Number(r?.max ?? 0) + 1;
}

/** Ammissione deliberata dal Consiglio direttivo: numero nel libro soci e, se richiesto, email al socio. */
export async function admitMember(ctx: Ctx, input: { id: string; notify: boolean }, now = new Date()): Promise<{ number: number }> {
  assertManage(ctx);
  const m = await withTransaction(async (tx) => {
    const m = await lockMember(tx, input.id);
    if (m.status !== 'applied') throw new DomainError('CONFLICT', { message: m.status === 'awaiting_payment' ? 'La quota non risulta ancora pagata.' : 'La domanda non è da valutare.' });
    if (needsGuardian(m, now)) throw new DomainError('CONFLICT', { message: 'Manca la conferma del genitore (socio minorenne).' });
    const number = await nextMemberNumber(tx);
    await tx.update(associationMembers).set({ status: 'admitted', number, admittedAt: now, updatedAt: now }).where(eq(associationMembers.id, m.id));
    await audit(tx, ctx, 'membership.admitted', { entityType: 'member', entityId: m.id, after: { number } });
    return { ...m, number };
  });
  if (input.notify) {
    await sendLoggedEmail(
      actionEmail({
        sender: 'iscrizioni',
        to: m.email,
        subject: 'Benvenuto nella Pro Loco Gasperina',
        intro: `Ciao ${m.firstName}, il Consiglio direttivo ha accolto la tua domanda: benvenuto nella Pro Loco Gasperina! Nell’area soci trovi la tessera digitale, la ricevuta della quota e, quando ci sono, i tuoi codici sconto per gli eventi.`,
        highlight: { label: 'Numero di tessera', value: String(m.number).padStart(4, '0') },
        button: 'Apri la tua area soci',
        url: `${siteUrl()}/soci/${m.accessToken}`,
        outro: m.wantsPaperCard ? 'Ti faremo sapere quando la tessera UNPLI cartacea è pronta.' : 'Il link è personale: non inoltrarlo.',
      }),
      { templateKey: 'membership.admitted' },
    );
  }
  return { number: m.number };
}

export const RejectInput = z.object({ id: z.uuid(), reason: z.string().trim().min(3, 'Scrivi il motivo: va comunicato a chi ha fatto domanda.').max(1000), notify: z.boolean() });

/** Rifiuto motivato (art. 23 CTS): la quota pagata passa "da restituire". */
export async function rejectMember(ctx: Ctx, input: z.input<typeof RejectInput>, now = new Date()): Promise<void> {
  assertManage(ctx);
  const data = RejectInput.parse(input);
  const m = await withTransaction(async (tx) => {
    const m = await lockMember(tx, data.id);
    if (m.status !== 'applied' && m.status !== 'awaiting_payment') throw new DomainError('CONFLICT', { message: 'Si può respingere solo una domanda non ancora accolta.' });
    await tx.update(associationMembers).set({ status: 'rejected', endedAt: now, endReason: data.reason, updatedAt: now }).where(eq(associationMembers.id, m.id));
    await tx.update(membershipFees).set({ status: 'refund_due', updatedAt: now }).where(and(eq(membershipFees.memberId, m.id), eq(membershipFees.status, 'paid')));
    await tx.update(membershipFees).set({ status: 'cancelled', updatedAt: now }).where(and(eq(membershipFees.memberId, m.id), eq(membershipFees.status, 'pending')));
    await audit(tx, ctx, 'membership.rejected', { entityType: 'member', entityId: m.id });
    return m;
  });
  if (data.notify) {
    await sendLoggedEmail(
      actionEmail({
        sender: 'iscrizioni',
        to: m.email,
        subject: 'Esito della domanda d’iscrizione',
        intro: `Ciao ${m.firstName}, il Consiglio direttivo non ha accolto la tua domanda d’iscrizione. Motivo: ${data.reason}`,
        outro: 'Se hai versato la quota ti verrà restituita. Entro 60 giorni da questa comunicazione puoi chiedere che sulla domanda si pronunci l’Assemblea dei soci (art. 3.13 dello statuto): basta rispondere a questa email. Per qualsiasi domanda scrivici.',
      }),
      { templateKey: 'membership.rejected' },
    );
  }
}

export const EndInput = z.object({ id: z.uuid(), kind: z.enum(['withdrawn', 'excluded']), reason: z.string().trim().min(3, 'Scrivi il motivo.').max(1000) });

/** Recesso o esclusione: il socio resta nel libro con la data di uscita. */
export async function endMembership(ctx: Ctx, input: z.input<typeof EndInput>, now = new Date()): Promise<void> {
  assertManage(ctx);
  const data = EndInput.parse(input);
  await withTransaction(async (tx) => {
    const m = await lockMember(tx, data.id);
    if (m.status !== 'admitted') throw new DomainError('CONFLICT', { message: 'Solo un socio può recedere o essere escluso.' });
    await tx.update(associationMembers).set({ status: data.kind, endedAt: now, endReason: data.reason, updatedAt: now }).where(eq(associationMembers.id, m.id));
    // I codici sconto non ancora usati smettono di valere.
    await tx.update(discountsV2).set({ active: false, updatedAt: now }).where(and(eq(discountsV2.memberId, m.id), eq(discountsV2.usedCount, 0)));
    await audit(tx, ctx, `membership.${data.kind}`, { entityType: 'member', entityId: m.id });
  });
}

export const RefundFeeInput = z.object({ feeId: z.uuid(), note: z.string().trim().min(3, 'Scrivi come è stata restituita (es. storno Nexi, bonifico del…).').max(500) });

export async function markFeeRefunded(ctx: Ctx, input: z.input<typeof RefundFeeInput>, now = new Date()): Promise<void> {
  assertManage(ctx);
  const data = RefundFeeInput.parse(input);
  await withTransaction(async (tx) => {
    const [fee] = await tx.select().from(membershipFees).where(eq(membershipFees.id, data.feeId)).for('update');
    if (!fee) throw new DomainError('NOT_FOUND');
    if (fee.status !== 'refund_due' && fee.status !== 'paid') throw new DomainError('CONFLICT', { message: 'Questa quota non è da restituire.' });
    await tx.update(membershipFees).set({ status: 'refunded', refundedAt: now, refundNote: data.note, updatedAt: now }).where(eq(membershipFees.id, fee.id));
    await audit(tx, ctx, 'membership.fee_refunded', { entityType: 'membership_fee', entityId: fee.id, after: { code: fee.code, totalCents: fee.totalCents } });
  });
}

export const RecordFeeInput = z.object({
  memberId: z.uuid(),
  year: z.number().int().min(2000).max(2100),
  method: z.enum(['cash', 'bank_transfer']),
  extraEuro: z.number().min(0).max(1000).nullish(),
});

/** Quota incassata a mano (contanti o bonifico): se c'era una quota da pagare la chiude, altrimenti la crea. */
export async function recordFeePayment(ctx: Ctx, input: z.input<typeof RecordFeeInput>, now = new Date()): Promise<{ code: string }> {
  assertManage(ctx);
  const data = RecordFeeInput.parse(input);
  const effect = await withTransaction(async (tx) => {
    const m = await lockMember(tx, data.memberId);
    if (!['awaiting_payment', 'applied', 'admitted'].includes(m.status)) throw new DomainError('CONFLICT', { message: 'Questa persona non è socia.' });
    const [existing] = await tx
      .select()
      .from(membershipFees)
      .where(and(eq(membershipFees.memberId, m.id), eq(membershipFees.year, data.year), inArray(membershipFees.status, ['pending', 'paid', 'refund_due'])))
      .for('update');
    if (existing && existing.status !== 'pending') throw new DomainError('CONFLICT', { message: `La quota ${data.year} è già registrata.` });
    const fee = existing ?? (await insertFee(tx, { memberId: m.id, year: data.year, ...feeAmounts(m.memberType as MemberType, data.extraEuro) }));
    const effect = await markFeePaid(tx, fee, { method: data.method, providerRef: null, raw: null, at: now });
    await audit(tx, ctx, 'membership.fee_recorded', { entityType: 'membership_fee', entityId: fee.id, after: { code: fee.code, method: data.method } });
    return effect;
  });
  if (effect.firstPayment) await afterPayment(effect);
  return { code: effect.code };
}

export const ManualMemberInput = PersonFields.extend({
  /** Socio già ammesso (domanda su carta già deliberata): riceve subito il numero. */
  admitted: z.boolean(),
  admittedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  notes: optional(1000),
});

/** Socio inserito dalla segreteria (domanda su carta). La quota si registra a parte. */
export async function addMemberManually(ctx: Ctx, input: z.input<typeof ManualMemberInput>, now = new Date()): Promise<{ id: string }> {
  assertManage(ctx);
  const data = ManualMemberInput.parse(input);
  const { admitted, admittedOn, notes, ...person } = data;
  try {
    return await withTransaction(async (tx) => {
      const number = admitted ? await nextMemberNumber(tx) : null;
      const [row] = await tx
        .insert(associationMembers)
        .values({
          ...person,
          birthProvince: person.birthProvince?.toUpperCase() ?? null,
          province: person.province?.toUpperCase() ?? null,
          notes,
          status: admitted ? 'admitted' : 'applied',
          number,
          admittedAt: admitted ? (admittedOn ? new Date(`${admittedOn}T12:00:00Z`) : now) : null,
          accessToken: randomToken(),
          appliedAt: now,
        })
        .returning({ id: associationMembers.id });
      await audit(tx, ctx, 'membership.added', { entityType: 'member', entityId: row.id, after: { number, admitted } });
      return row;
    });
  } catch (error) {
    if (isUnique(error, 'association_members_tax_code_open_uq')) throw new DomainError('CONFLICT', { message: 'C’è già un socio o una domanda aperta con questo codice fiscale.' });
    throw error;
  }
}

export const UpdateMemberInput = PersonFields.extend({ id: z.uuid(), paperCardNumber: optional(40), notes: optional(1000) });

export async function updateMember(ctx: Ctx, input: z.input<typeof UpdateMemberInput>): Promise<void> {
  assertManage(ctx);
  const { id, ...data } = UpdateMemberInput.parse(input);
  await withTransaction(async (tx) => {
    await lockMember(tx, id);
    await tx
      .update(associationMembers)
      .set({ ...data, birthProvince: data.birthProvince?.toUpperCase() ?? null, province: data.province?.toUpperCase() ?? null, updatedAt: new Date() })
      .where(eq(associationMembers.id, id));
    await audit(tx, ctx, 'membership.updated', { entityType: 'member', entityId: id });
  });
}

/** Link all'area soci mandato di nuovo dalla segreteria. */
export async function resendAreaLink(ctx: Ctx, id: string): Promise<void> {
  assertManage(ctx);
  const [m] = await getDb().select({ email: associationMembers.email }).from(associationMembers).where(eq(associationMembers.id, z.uuid().parse(id)));
  if (!m) throw new DomainError('NOT_FOUND');
  await sendAccessLink(m.email);
}

/** Libro soci in CSV (separatore ";", BOM per Excel), con le quote pagate anno per anno. */
export async function exportRegisterCsv(ctx: Ctx): Promise<string> {
  const rows = await listMembers(ctx);
  const years = [...new Set(rows.flatMap((r) => r.paidYears))].sort();
  const cell = (v: unknown) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const date = (iso: string | null) => (iso ? new Intl.DateTimeFormat('it-IT', { timeZone: TIME_ZONE }).format(new Date(iso)) : '');
  const head = ['Numero', 'Stato', 'Tipo', 'Cognome', 'Nome', 'Luogo di nascita', 'Data di nascita', 'Codice fiscale', 'Indirizzo', 'Comune', 'CAP', 'Provincia', 'Telefono', 'Email', 'Domanda', 'Ammissione', 'Uscita', 'Motivo uscita', 'Tessera UNPLI', ...years.map((y) => `Quota ${y}`)];
  const lines = rows
    .filter((r) => r.number !== null)
    .map((r) =>
      [
        r.number,
        r.status === 'admitted' ? 'Socio' : r.status === 'withdrawn' ? 'Recesso' : r.status === 'excluded' ? 'Escluso' : r.status,
        r.memberType,
        r.lastName,
        r.firstName,
        `${r.birthPlace}${r.birthProvince ? ` (${r.birthProvince})` : ''}`,
        r.birthDate.split('-').reverse().join('/'),
        r.taxCode,
        `${r.address}${r.streetNumber ? ` ${r.streetNumber}` : ''}`,
        r.city,
        r.postalCode,
        r.province,
        r.phone,
        r.email,
        date(r.appliedAt),
        date(r.admittedAt),
        date(r.endedAt),
        r.endReason,
        r.paperCardNumber ?? (r.wantsPaperCard ? 'richiesta' : ''),
        ...years.map((y) => (r.paidYears.includes(y) ? 'pagata' : '')),
      ]
        .map(cell)
        .join(';'),
    );
  await audit(getDb(), ctx, 'membership.exported', { entityType: 'member' });
  return `\uFEFF${[head.map(cell).join(';'), ...lines].join('\r\n')}\r\n`;
}

/** Soci in regola per l'anno: ammessi e con la quota di quell'anno pagata (per i codici sconto). */
export async function membersInGoodStanding(db: Db, year: number) {
  return db
    .select({ id: associationMembers.id, number: associationMembers.number, firstName: associationMembers.firstName, lastName: associationMembers.lastName, email: associationMembers.email })
    .from(associationMembers)
    .innerJoin(membershipFees, and(eq(membershipFees.memberId, associationMembers.id), eq(membershipFees.year, year), eq(membershipFees.status, 'paid')))
    .where(and(eq(associationMembers.status, 'admitted'), isNotNull(associationMembers.number)))
    .orderBy(asc(associationMembers.number));
}

// ─── Tessera digitale ─────────────────────────────────────────────────────────

/**
 * Codice del QR della tessera: firma del socio con AUTH_SECRET, non il link dell'area (che darebbe
 * accesso ai dati). Chi lo inquadra vede solo nome, numero e anno di validità.
 */
export function cardCode(memberId: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET mancante');
  return createHmac('sha256', secret).update(`tessera:${memberId}`).digest('base64url').slice(0, 20);
}

export type CardCheck = { name: string; number: number; status: MemberStatus; validYear: number | null } | null;

/** Verifica di una tessera dal QR (pagina pubblica, senza dati oltre a nome, numero e validità). */
export async function verifyCard(code: string, now = new Date()): Promise<CardCheck> {
  if (!/^[A-Za-z0-9_-]{20}$/.test(code)) return null;
  const rows = await getDb()
    .select({ id: associationMembers.id, number: associationMembers.number, first: associationMembers.firstName, last: associationMembers.lastName, status: associationMembers.status })
    .from(associationMembers)
    .where(isNotNull(associationMembers.number));
  const expected = Buffer.from(code);
  const m = rows.find((r) => {
    const c = Buffer.from(cardCode(r.id));
    return c.length === expected.length && timingSafeEqual(c, expected);
  });
  if (!m) return null;
  const paid = await getDb()
    .select({ year: membershipFees.year })
    .from(membershipFees)
    .where(and(eq(membershipFees.memberId, m.id), eq(membershipFees.status, 'paid')));
  const years = paid.map((p) => p.year);
  const year = currentYear(now);
  return { name: `${m.first} ${m.last}`, number: m.number!, status: m.status, validYear: years.includes(year) ? year : years.includes(year + 1) ? year + 1 : null };
}
