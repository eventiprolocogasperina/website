// Merchandising: costanti ed etichette condivise tra server e pagine dell'admin. Funzioni pure.

/**
 * Edizione nascosta che contiene le prenotazioni e le vendite a mano del merchandising: non compare
 * nel selettore delle edizioni, nella Panoramica né sul sito (è "Solo cassa", src/lib/edition-setup.ts).
 */
export const MERCH_EDITION_SLUG = "merchandising";

export const MERCH_PAYMENTS = [
  "none",
  "cash",
  "card_pos",
  "bank_transfer",
] as const;
export type MerchPayment = (typeof MERCH_PAYMENTS)[number];

export const MERCH_PAYMENT_LABELS: Record<MerchPayment, string> = {
  none: "Non ancora (paga al ritiro)",
  cash: "Contanti",
  card_pos: "POS (carta)",
  bank_transfer: "Bonifico",
};

/** Canale di una vendita nella scheda cumulativa. */
export type MerchChannel = "manual" | "pos" | "online" | "admin";
export const MERCH_CHANNEL_LABELS: Record<MerchChannel, string> = {
  manual: "A mano",
  pos: "Cassa",
  online: "Online",
  admin: "Admin agli eventi",
};

export function merchChannelOf(
  channel: string,
  isContainer: boolean,
): MerchChannel {
  if (isContainer) return "manual";
  if (channel === "pos") return "pos";
  if (channel === "online" || channel === "paylink") return "online";
  return "admin";
}

/** Nome del prodotto per una variante: "T-shirt Pro Loco · M", o solo il nome se la variante è unica. */
export function merchProductName(item: string, variant: string): string {
  return variant.trim() ? `${item} · ${variant.trim()}` : item;
}

/**
 * Pezzi di una variante. In magazzino = carichi e rettifiche − venduti agli eventi − consegnati a mano.
 * Disponibili = in magazzino − prenotati non ancora consegnati (possono andare sotto zero: pezzi da ordinare).
 */
export function merchStock(v: {
  movements: number;
  eventSold: number;
  delivered: number;
  reserved: number;
}) {
  const inStock = v.movements - v.eventSold - v.delivered;
  return { inStock, available: inStock - v.reserved };
}

/** Link dell'admin per una sezione di un'edizione; l'edizione nascosta del merchandising ha la sua pagina. */
export function editionAdminHref(slug: string, section = ""): string {
  if (slug === MERCH_EDITION_SLUG)
    return section === "rimborsi" ? "/admin/rimborsi" : "/admin/merchandising";
  return `/admin/e/${slug}${section ? `/${section}` : ""}`;
}
