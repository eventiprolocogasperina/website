// Dati che le rotte /api/tg/* mandano alla Mini App Telegram. Solo tipi, condivisi tra server e browser.

export type TgPerms = {
  /** Ordini con dati personali (orders.read) su almeno un'edizione. */
  orders: boolean;
  /** Soci, quote e riunioni (members.manage). */
  members: boolean;
  /** Notizie e avviso sul sito (content.edit). */
  content: boolean;
  /** Spese (costs.write) su almeno un'edizione o sull'associazione. */
  costs: boolean;
  /** Posti e codici sconto (catalog.edit) su almeno un'edizione. */
  catalog: boolean;
  /** Foto nella galleria (content.edit o photos.moderate). */
  photos: boolean;
};

export type TgMe = { name: string; perms: TgPerms };

export type TgSession = { id: string; label: string; startsAt: string; status: string; capacity: number | null; used: number; remaining: number | null; canEdit: boolean };

export type TgEvent = {
  slug: string;
  title: string;
  status: string;
  /** true nei giorni dell'evento (o con l'edizione "in corso"): la schermata Oggi diventa la modalità evento. */
  eventDay: boolean;
  money: {
    onlineOrders: number;
    onlineCents: number;
    cashCents: number;
    cashByMethod: Array<{ label: string; cents: number }>;
    totalCents: number;
    tickets: number;
  } | null;
  entries: { today: number; total: number } | null;
  registers: Array<{ name: string; openedAt: string; sales: number; cents: number | null }>;
  sessions: TgSession[];
  /** Quote (scorte) di prodotti quasi finite: almeno l'80%. */
  lowStock: Array<{ name: string; used: number; size: number }>;
  /** Cose che non vanno: casse dimenticate, date esaurite, controlli del sito falliti. */
  problems: string[];
};

export type TgAgendaRow = { key: string; day: string; title: string; detail: string; kind: 'edition' | 'meeting' | 'deadline'; late?: boolean };

export type TgToday = {
  me: TgMe;
  event: TgEvent | null;
  otherEvents: Array<{ slug: string; title: string; status: string; startsOn: string | null }>;
  agenda: TgAgendaRow[];
  /** Edizioni in vendita (solo con orders.read). */
  sales: TgSale[];
};

/** Andamento delle vendite di un'edizione aperta: ordini venduti (pagati e rimborsati in parte). */
export type TgSale = {
  slug: string;
  title: string;
  status: string;
  startsOn: string | null;
  tickets: number;
  orders: number;
  cents: number;
  onlineCents: number;
  posCents: number;
  /** Ordini con il link di pagamento o da pagare all'evento, non ancora pagati. */
  pending: number;
  today: { orders: number; tickets: number; cents: number };
  week: { tickets: number; previous: number };
  /** Biglietti venduti negli ultimi 14 giorni, dal più vecchio a oggi. */
  days: number[];
  capacity: number | null;
  sessions: Array<{ id: string; label: string; startsAt: string; status: string; capacity: number | null; used: number }>;
  products: Array<{ name: string; kind: string; quantity: number; cents: number }>;
};

/** Edizione in cui si può creare un ordine dalla Mini App, con i prezzi del listino (indicativi). */
export type TgOrderEdition = {
  id: string;
  slug: string;
  title: string;
  /** Si può mandare il link di pagamento (modulo attivo e stato giusto). */
  paylink: boolean;
  /** Si possono rimandare i biglietti per email. */
  canSendTickets: boolean;
  sessions: Array<{ id: string; label: string; status: string; remaining: number | null }>;
  products: Array<{ id: string; name: string; kind: string; priceCents: number; requiresSession: boolean; paylink: boolean }>;
};

export type TgOrderCreated = { code: string; status: string; totalCents: number; emailSent: boolean | null; payUrl: string | null };

export type TgTodoLink = { key: string; text: string; href: string; urgent?: boolean };

export type TgTodo = {
  items: TgTodoLink[];
  applications: Array<{ id: string; name: string; appliedAt: string; minor: boolean }>;
  feesDue: Array<{ id: string; name: string; number: number | null; status: string }>;
  feesDueTotal: number;
  feeYear: number;
  fullSessions: Array<{ id: string; edition: string; label: string; used: number; capacity: number; status: string }>;
};

export type TgOrderHit = { id: string; code: string; name: string | null; edition: string; session: string | null; status: string; channel: string; totalCents: number; createdAt: string; tickets: number; checkedIn: number; canResend: boolean };
export type TgMemberHit = { id: string; number: number | null; name: string; status: string; email: string; paidCurrentYear: boolean; paidYears: number[] };
export type TgSearch = { orders: TgOrderHit[]; ordersTotal: number; members: TgMemberHit[]; feeYear: number };

export type TgEditionOption = { slug: string; title: string; status: string };

export type TgOptions = {
  discountEditions: TgEditionOption[];
  costEditions: TgEditionOption[];
  /** Spese generali dell'associazione (costs.write senza edizione). */
  costsGeneral: boolean;
  photoEditions: TgEditionOption[];
  costCategories: string[];
  notice: { text: string; href: string | null; tone: string; until: string; by: string | null } | null;
  notes: { nextMeeting: { id: string; title: string; startsAt: string } | null; waiting: number; canTranscribe: boolean } | null;
  orderEditions: TgOrderEdition[];
  /** L'utente può creare ordini (orders.edit) almeno su un'edizione: il riquadro si vede anche se nessuna è in vendita. */
  canCreateOrders: boolean;
};
