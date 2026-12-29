// Regole dell'area soci, senza database: stati, anno della quota, importi e codici.
import { TIME_ZONE } from '@/lib/dates';

export type MemberStatus = 'awaiting_payment' | 'applied' | 'admitted' | 'rejected' | 'withdrawn' | 'excluded';
export type FeeStatus = 'pending' | 'paid' | 'refund_due' | 'refunded' | 'cancelled';
export type MemberType = 'ordinario' | 'sostenitore';

export const MEMBER_STATUS_LABELS: Record<MemberStatus, string> = {
  awaiting_payment: 'Quota da pagare',
  applied: 'Domanda da valutare',
  admitted: 'Socio',
  rejected: 'Domanda respinta',
  withdrawn: 'Recesso',
  excluded: 'Escluso',
};

export const FEE_STATUS_LABELS: Record<FeeStatus, string> = {
  pending: 'Da pagare',
  paid: 'Pagata',
  refund_due: 'Da restituire',
  refunded: 'Restituita',
  cancelled: 'Annullata',
};

export const FEE_METHOD_LABELS: Record<string, string> = { nexi: 'Carta (online)', cash: 'Contanti', bank_transfer: 'Bonifico' };

/** Quota annuale del socio ordinario, la stessa del modulo d'iscrizione di prima. */
export const BASE_FEE_CENTS = 2000;
/** Contributo volontario massimo del socio sostenitore, oltre la quota. */
export const MAX_EXTRA_CENTS = 100_000;

/**
 * Anno della quota pagata oggi. L'iscrizione vale fino al 31 dicembre: chi si iscrive o rinnova
 * dal 1° dicembre paga già l'anno dopo, così non compra una tessera che scade dopo pochi giorni.
 */
export function feeYearFor(now: Date): number {
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit' }).format(now).split('-').map(Number);
  return m === 12 ? y + 1 : y;
}

/** Anno solare in corso a Roma: la tessera vale se la quota di quest'anno è pagata. */
export function currentYear(now: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, year: 'numeric' }).format(now));
}

export function feeAmounts(type: MemberType, extraEuro: number | null | undefined): { baseCents: number; extraCents: number; totalCents: number } {
  const extraCents = type === 'sostenitore' && extraEuro && extraEuro > 0 ? Math.min(Math.round(extraEuro * 100), MAX_EXTRA_CENTS) : 0;
  return { baseCents: BASE_FEE_CENTS, extraCents, totalCents: BASE_FEE_CENTS + extraCents };
}

/** Prefisso dei codici delle quote: "SOC27". Ha tre lettere, i codici ordine due: non si confondono. */
export const feeCodePrefix = (year: number) => `SOC${String(year % 100).padStart(2, '0')}`;

/** true se il codice (con o senza trattino) è di una quota e non di un ordine. */
export function isFeeCode(code: string): boolean {
  return /^SOC\d{2}-?[A-Z0-9]{4}$/.test(code);
}

/** Codice sconto personale del socio per un'edizione: "SOCIO-0042-ZC26". */
export function memberDiscountCode(memberNumber: number, orderPrefix: string): string {
  return `SOCIO-${String(memberNumber).padStart(4, '0')}-${orderPrefix}`;
}

/** Il socio è in regola nell'anno se la quota di quell'anno risulta pagata. */
export function inGoodStanding(status: MemberStatus, paidYears: readonly number[], year: number): boolean {
  return status === 'admitted' && paidYears.includes(year);
}

/** Codice fiscale di persona fisica (16 caratteri, omocodie comprese). */
export function isPersonalTaxCode(v: string): boolean {
  return /^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(v.trim().toUpperCase());
}
