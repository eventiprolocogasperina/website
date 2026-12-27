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
  title: string;
  orderCode: string;
  editionTitle: string;
  payerName: string | null;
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
    r.payerName ? `Ricevuto da: ${r.payerName}` : '',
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
