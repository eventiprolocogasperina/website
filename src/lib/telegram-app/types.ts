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

export type TgToday = { me: TgMe; event: TgEvent | null; otherEvents: Array<{ slug: string; title: string; status: string; startsOn: string | null }>; agenda: TgAgendaRow[] };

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
};
