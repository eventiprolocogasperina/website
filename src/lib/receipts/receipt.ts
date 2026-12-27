// Ricevuta dei contributi: dati e regole pure, senza database, per il PDF, l'email e (più avanti) la
// stampa ESC/POS. Il dominio li riempie in src/server/domain/receipts.

import { TIME_ZONE } from '@/lib/dates';

/** Soglia oltre la quale sulle ricevute non soggette a IVA si applica l'imposta di bollo (77,47 €). */
export const STAMP_DUTY_THRESHOLD_CENTS = 7747;

/** Metodi di pagamento che portano denaro: un omaggio non ha ricevuta. */
export const RECEIPT_METHODS = ['nexi', 'cash', 'card_pos', 'bank_transfer'] as const;

export const RECEIPT_METHOD_LABEL: Record<string, string> = {
  nexi: 'Carta online',
  cash: 'Contanti',
  card_pos: 'Carta (POS)',
  bank_transfer: 'Bonifico',
};

export type ReceiptIssuer = {
  name: string;
  taxCode: string;
  vatNumber: string;
  address: string;
  email: string;
};

export type ReceiptView = {
  /** "2026/0042" */
  number: string;
  /** "24/10/2026" */
  issuedOn: string;
  issuer: ReceiptIssuer;
  /** Logo della Pro Loco (data URI PNG), in alto a destra. */
  logo?: string;
  title: string;
  orderCode: string;
  editionTitle: string;
  /** Destinatario, se è già stato inserito. Senza, il PDF non si crea. */
  recipient: { name: string; taxCodeLabel: string; address: string | null; email: string } | null;
  lines: Array<{ name: string; quantity: number; unitLabel: string; totalLabel: string }>;
  discountLabel: string | null;
  totalLabel: string;
  methods: string;
  /** "Rimborsato 10,00 € il …" se l'ordine ha rimborsi pagati. */
  refundNote: string | null;
  legalText: string;
  /** Riga del bollo, solo sopra soglia e se impostata. */
  stampText: string | null;
};

/** "2026/0042": anno e numero progressivo a 4 cifre (5 o più se servono). */
export function formatReceiptNumber(year: number, number: number): string {
  return `${year}/${String(number).padStart(4, '0')}`;
}

/** Anno solare della data nel fuso di Roma: la ricevuta del 31 dicembre alle 23:30 resta dell'anno vecchio. */
export function romeYear(date: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, year: 'numeric' }).format(date));
}

/** La riga del bollo va sulla ricevuta? Solo se il testo è impostato e il totale supera la soglia. */
export function stampLine(totalCents: number, stampText: string): string | null {
  const t = stampText.trim();
  return t && totalCents > STAMP_DUTY_THRESHOLD_CENTS ? t : null;
}

/** Un ordine ha diritto alla ricevuta se è stato pagato, con un importo, e con almeno un pagamento in denaro. */
export function isReceiptEligible(order: { status: string; paidAt: Date | null; totalCents: number }, succeededMethods: string[]): boolean {
  if (!order.paidAt || order.totalCents <= 0) return false;
  if (!['paid', 'partially_refunded', 'refunded'].includes(order.status)) return false;
  return succeededMethods.some((m) => (RECEIPT_METHODS as readonly string[]).includes(m));
}

/** Testo semplice della ricevuta, per l'email e per la stampa a righe di domani. */
export function receiptPlainText(r: ReceiptView): string {
  const issuer = [r.issuer.name, r.issuer.address, `C.F. ${r.issuer.taxCode}${r.issuer.vatNumber ? ` · P.IVA ${r.issuer.vatNumber}` : ''}`].filter(Boolean);
  return [
    ...issuer,
    '',
    `${r.title} n. ${r.number} del ${r.issuedOn}`,
    `Ordine ${r.orderCode} · ${r.editionTitle}`,
    r.recipient ? `Ricevuto da: ${r.recipient.name} · ${r.recipient.taxCodeLabel}` : '',
    r.recipient?.address ?? '',
    '',
    ...r.lines.map((l) => `${l.quantity} × ${l.name}: ${l.totalLabel}`),
    r.discountLabel ?? '',
    `Totale: ${r.totalLabel} (${r.methods})`,
    r.refundNote ?? '',
    '',
    r.legalText,
    r.stampText ?? '',
  ]
    .filter((line, i, all) => line !== '' || (all[i - 1] ?? '') !== '')
    .join('\n')
    .trim();
}

/*
 * Destinatario della ricevuta: si inserisce o si conferma prima di creare il PDF. Per una persona nome,
 * cognome, codice fiscale ed email; per un ente o un'azienda denominazione, codice fiscale o partita IVA,
 * sede (facoltativa) ed email. Nessun altro dato è richiesto da una ricevuta non fiscale.
 */
export type RecipientKind = 'person' | 'entity';
export type ReceiptRecipient = {
  kind: RecipientKind;
  firstName: string;
  lastName: string;
  company: string;
  taxCode: string;
  email: string;
  address: string;
};

const ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];
const OMOCODE = 'LMNPQRSTUV';

/** Codice fiscale di una persona (16 caratteri), con il carattere di controllo e le omocodie. */
export function isPersonalTaxCode(raw: string): boolean {
  const cf = raw.trim().toUpperCase();
  if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(cf)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    const ch = cf[i];
    const n = /[0-9]/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 65;
    sum += i % 2 === 0 ? ODD[n] : n;
  }
  return String.fromCharCode(65 + (sum % 26)) === cf[15] && [6, 7, 9, 10, 12, 13, 14].every((i) => /[0-9]/.test(cf[i]) || OMOCODE.includes(cf[i]));
}

/** Codice fiscale numerico o partita IVA (11 cifre), con la cifra di controllo. */
export function isNumericTaxCode(raw: string): boolean {
  const v = raw.trim();
  if (!/^\d{11}$/.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let d = Number(v[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10 === Number(v[10]);
}

/** Errori del modulo, per campo (vuoto = tutto a posto). */
export function recipientErrors(r: ReceiptRecipient): Partial<Record<keyof ReceiptRecipient, string>> {
  const e: Partial<Record<keyof ReceiptRecipient, string>> = {};
  if (r.kind === 'person') {
    if (r.firstName.trim().length < 2) e.firstName = 'Scrivi il nome.';
    if (r.lastName.trim().length < 2) e.lastName = 'Scrivi il cognome.';
    if (!isPersonalTaxCode(r.taxCode)) e.taxCode = 'Codice fiscale non valido: controlla i 16 caratteri.';
  } else {
    if (r.company.trim().length < 2) e.company = 'Scrivi la denominazione.';
    if (!isNumericTaxCode(r.taxCode) && !isPersonalTaxCode(r.taxCode)) e.taxCode = 'Scrivi un codice fiscale o una partita IVA validi.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim())) e.email = 'Scrivi un indirizzo email valido.';
  return e;
}

/** Nome da stampare: "Mario Rossi" oppure la denominazione dell'ente. */
export const recipientDisplayName = (r: Pick<ReceiptRecipient, 'kind' | 'firstName' | 'lastName' | 'company'>) =>
  r.kind === 'entity' ? r.company.trim() : `${r.firstName.trim()} ${r.lastName.trim()}`.trim();

export const emptyRecipient = (over: Partial<ReceiptRecipient> = {}): ReceiptRecipient => ({ kind: 'person', firstName: '', lastName: '', company: '', taxCode: '', email: '', address: '', ...over });

/** Nome completo del cliente diviso in nome e cognome, per precompilare il modulo ("Maria Rosa Bianchi" → "Maria Rosa", "Bianchi"). */
export function splitFullName(full: string | null | undefined): { firstName: string; lastName: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] ?? '', lastName: '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}
