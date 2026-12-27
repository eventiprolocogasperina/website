// Regole pure della lista d'attesa: quando si apre e per quali date. Le usa getCheckout.

type SessionLike = { id: string; label: string; startsAt: string; status: string };
type ProductLike = { kind: string; requiresSession: boolean; remaining: Record<string, number | null> };

export type WaitlistSession = { id: string; label: string };

/** Stati dell'edizione in cui ha senso mettersi in lista: si vende o si è appena esaurito. */
const ACTIVE = ['on_sale', 'live', 'sold_out'];

/**
 * Date per cui ci si può mettere in lista, o null se la lista è chiusa.
 * - edizione `sold_out`: tutte le date future non annullate né rinviate;
 * - in vendita: solo le date esaurite; se non ci sono date, la lista si apre quando i biglietti
 *   d'ingresso senza data sono finiti.
 */
export function waitlistSessions(status: string, sessions: SessionLike[], products: ProductLike[], now = new Date()): WaitlistSession[] | null {
  if (!ACTIVE.includes(status)) return null;
  const future = sessions.filter((s) => new Date(s.startsAt).getTime() > now.getTime());
  const pick = (list: SessionLike[]) => list.map((s) => ({ id: s.id, label: s.label }));
  if (status === 'sold_out') return pick(future.filter((s) => s.status === 'open' || s.status === 'sold_out'));
  const soldOut = future.filter((s) => s.status === 'sold_out');
  if (soldOut.length) return pick(soldOut);
  const tickets = products.filter((p) => p.kind === 'ticket' && !p.requiresSession);
  if (tickets.length && tickets.every((p) => p.remaining[''] === 0)) return [];
  return null;
}

/** Etichette degli stati per l'admin e il CSV. */
export const WAITLIST_STATUS_LABELS = {
  waiting: 'In attesa',
  contacted: 'Contattato',
  purchased: 'Ha preso il posto',
  removed: 'Tolto dalla lista',
} as const;
export type WaitlistStatus = keyof typeof WAITLIST_STATUS_LABELS;

/** Testo del consenso mostrato sotto il modulo: si salva con l'iscrizione come prova. */
export const WAITLIST_CONSENT_TEXT =
  'Acconsento a essere contattato dalla Pro Loco Gasperina, per telefono o email, se si libera un posto per questo evento. I dati servono solo a questo.';
