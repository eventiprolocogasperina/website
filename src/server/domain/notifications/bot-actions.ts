import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { formatDateTime } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { EMPTY_FILTERS } from '@/lib/admin/order-filters';
import type { Ctx } from '@/server/auth/context-shared';
import { can, canSomewhere } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { editions, sessions } from '@/server/db/schema';
import { DomainError } from '@/server/domain/errors';
import { telegramBotApi, type TelegramBotApi } from '@/server/integrations/telegram-bot-api';
import type { InlineKeyboard } from '@/server/integrations/telegram';
import { log } from '@/server/log';
import { matchEdition, parseCommand } from './bot';
import { notAllowedMessage, notLinkedMessage, telegramCtx } from './bot-users';
import { sessionButtons } from './bot-buttons';
import { escapeHtml } from './messages';
import type { TgCallback, TgMessage, TgUpdate } from './news-bot';
import { runningEditions } from './reports';

/*
 * Comandi del bot che agiscono per conto di una persona collegata (Sistema › Notifiche › Persone
 * collegate), con i permessi del suo utente dell'admin:
 *
 * - /cerca <codice, email, telefono o nome>: stato degli ordini, biglietti entrati, bottone per
 *   rimandare i biglietti. Nella risposta solo codici, stati e importi, mai nomi o email (§18.11).
 * - /posti [edizione]: posti venduti per data, con i bottoni +10, +20, Chiudi/Riapri le vendite.
 *   Gli stessi bottoni arrivano con l'avviso "data quasi piena".
 *
 * Ogni bottone che cambia dati chiede prima una conferma ("Sì, conferma" / "No").
 * callback_data (max 64 byte): `o:rs:<ordine>`, `s:add:<data>:<n>`, `s:cls:<data>`, `s:opn:<data>`;
 * con `!` dopo l'azione (es. `s:add!:…`) è la conferma; `x` annulla.
 */

export type BotActionsDeps = {
  api: TelegramBotApi;
  actor(telegramUserId: number | undefined): Promise<Ctx | null>;
  searchOrders(ctx: Ctx, q: string): Promise<{ rows: OrderHit[]; total: number }>;
  resendTickets(ctx: Ctx, orderId: string): Promise<void>;
  orderCode(orderId: string): Promise<string | null>;
  editionSeats(ctx: Ctx, arg: string): Promise<SeatsReport | string>;
  sessionInfo(sessionId: string): Promise<{ label: string; edition: string; capacity: number | null; used: number; status: string } | null>;
  changeSession(ctx: Ctx, sessionId: string, change: { addCapacity: number } | { status: 'open' | 'closed' }): Promise<{ label: string; capacity: number | null; status: string }>;
};

export type OrderHit = { id: string; code: string; editionTitle: string; sessionLabel: string | null; status: string; channel: string; totalCents: number; createdAt: string; tickets: number; checkedIn: number };
export type SeatRow = { id: string; label: string; status: string; capacity: number | null; used: number };
export type SeatsReport = { edition: { slug: string; title: string }; sessions: SeatRow[] };

const ORDER_STATUS: Record<string, string> = {
  paid: '✅ pagato',
  partially_refunded: '↩️ rimborsato in parte',
  refunded: '↩️ rimborsato',
  pending: '⏳ in attesa di pagamento',
  cancelled: '✖️ annullato',
  expired: '⌛ scaduto',
  draft: '📝 bozza',
};
const SESSION_STATUS: Record<string, string> = { open: 'in vendita', closed: 'vendite chiuse', sold_out: 'esaurita', cancelled: 'annullata', postponed: 'rinviata' };
const CHANNEL: Record<string, string> = { online: 'online', pos: 'cassa', paylink: 'link di pagamento', invite: 'invito', admin: 'admin' };

export const SEARCH_HELP = 'Scrivi <code>/cerca</code> seguito da codice dell’ordine, email, telefono o nome (almeno 3 caratteri).';

// ─── Testi e bottoni (funzioni pure, testate) ──────────────────────────────────

export function ordersMessage(q: string, rows: OrderHit[], total: number): { text: string; keyboard?: InlineKeyboard } {
  if (!rows.length) return { text: `🔎 Nessun ordine trovato per “${escapeHtml(q)}”.` };
  const lines = rows.map((o) => {
    const entered = o.tickets ? `${o.checkedIn}/${o.tickets} entrati` : 'nessun biglietto';
    return (
      `<b>${escapeHtml(o.code)}</b> · ${ORDER_STATUS[o.status] ?? o.status}\n` +
      `   ${escapeHtml(o.editionTitle)}${o.sessionLabel ? ` · ${escapeHtml(o.sessionLabel)}` : ''}\n` +
      `   ${formatMoney(o.totalCents)} · ${CHANNEL[o.channel] ?? o.channel} · ${formatDateTime(o.createdAt)} · 🎟 ${entered}`
    );
  });
  const more = total > rows.length ? `\n\n<i>…e altri ${total - rows.length}: scrivi qualcosa di più preciso.</i>` : '';
  const resendable = rows.filter((o) => o.status === 'paid' || o.status === 'partially_refunded');
  return {
    text: `🔎 <b>${total === 1 ? '1 ordine' : `${total} ordini`}</b> per “${escapeHtml(q)}”\n\n${lines.join('\n\n')}${more}`,
    keyboard: resendable.length ? { inline_keyboard: resendable.map((o) => [{ text: `📧 Rimanda i biglietti · ${o.code}`, callback_data: `o:rs:${o.id}` }]) } : undefined,
  };
}

const seatsLine = (s: { label: string; status: string; capacity: number | null; used: number }) =>
  `▪️ <b>${escapeHtml(s.label)}</b>: ${s.used}${s.capacity !== null ? `/${s.capacity} · liberi ${Math.max(0, s.capacity - s.used)}` : ' (senza limite)'}${s.status !== 'open' ? ` · ${SESSION_STATUS[s.status] ?? s.status}` : ''}`;

export function seatsMessage(r: SeatsReport): { text: string; keyboard?: InlineKeyboard } {
  if (!r.sessions.length) return { text: `ℹ️ ${escapeHtml(r.edition.title)}: nessuna data futura.` };
  const rows = r.sessions.map((s) => sessionButtons(s)).filter((row) => row.length);
  return {
    text: `🎟 <b>Posti · ${escapeHtml(r.edition.title)}</b>\n\n${r.sessions.map(seatsLine).join('\n')}\n\n<i>I bottoni chiedono sempre una conferma. “Chiudi” ferma le vendite di quella data, online e in cassa.</i>`,
    keyboard: rows.length ? { inline_keyboard: rows } : undefined,
  };
}

const CONFIRM = (data: string): InlineKeyboard => ({ inline_keyboard: [[{ text: '✅ Sì, conferma', callback_data: data }, { text: '✖️ No', callback_data: 'x' }]] });

/** Domanda di conferma per un bottone, o null se i dati del bottone non sono validi. */
export function parseAction(data: string): { kind: 'resend'; orderId: string; confirmed: boolean } | { kind: 'seats'; sessionId: string; change: { addCapacity: number } | { status: 'open' | 'closed' }; confirmed: boolean } | { kind: 'cancel' } | null {
  if (data === 'x') return { kind: 'cancel' };
  const [scope, action = '', id = '', extra] = data.split(':');
  const confirmed = action.endsWith('!');
  const a = action.replace('!', '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  if (scope === 'o' && a === 'rs') return { kind: 'resend', orderId: id, confirmed };
  if (scope !== 's') return null;
  if (a === 'add') {
    const n = Number(extra);
    return Number.isInteger(n) && n > 0 && n <= 100 ? { kind: 'seats', sessionId: id, change: { addCapacity: n }, confirmed } : null;
  }
  if (a === 'cls') return { kind: 'seats', sessionId: id, change: { status: 'closed' }, confirmed };
  if (a === 'opn') return { kind: 'seats', sessionId: id, change: { status: 'open' }, confirmed };
  return null;
}

// ─── Dipendenze vere ───────────────────────────────────────────────────────────

const defaultDeps = (): BotActionsDeps => ({
  api: telegramBotApi(),
  actor: telegramCtx,
  async searchOrders(ctx, q) {
    const { listOrders } = await import('@/server/domain/orders/admin-list');
    const res = await listOrders(ctx, null, { ...EMPTY_FILTERS, q });
    return { rows: res.rows.slice(0, 5), total: res.total };
  },
  async resendTickets(ctx, orderId) {
    const { resendTickets } = await import('@/server/domain/orders');
    await resendTickets(ctx, { orderId });
  },
  async orderCode(orderId) {
    const { ordersV2 } = await import('@/server/db/schema');
    const [o] = await getDb().select({ code: ordersV2.code }).from(ordersV2).where(eq(ordersV2.id, orderId));
    return o?.code ?? null;
  },
  async editionSeats(ctx, arg) {
    const rows = await getDb().select({ id: editions.id, slug: editions.slug, title: editions.title, status: editions.status, startsAt: editions.startsAt }).from(editions);
    const edition = arg ? matchEdition(rows.filter((r) => r.status !== 'draft'), arg) : (await runningEditions())[0];
    if (!edition) return arg ? `ℹ️ Nessuna edizione trovata per “${escapeHtml(arg)}”. Scrivi /edizioni per l’elenco.` : 'ℹ️ Nessuna edizione in corso o in vendita. Scrivi /posti &lt;edizione&gt;.';
    if (!can(ctx, 'catalog.edit', { edition: edition.slug })) return notAllowedMessage;
    const { getAvailability } = await import('@/server/domain/catalog');
    const [list, availability] = await Promise.all([
      getDb()
        .select({ id: sessions.id, label: sessions.label, status: sessions.status, capacity: sessions.capacity, startsAt: sessions.startsAt })
        .from(sessions)
        .where(and(eq(sessions.editionId, edition.id), inArray(sessions.status, ['open', 'closed', 'sold_out'])))
        .orderBy(asc(sessions.startsAt)),
      getAvailability(edition.id),
    ]);
    const now = Date.now() - 6 * 3_600_000; // Anche la data in corso oggi.
    return {
      edition,
      sessions: list
        .filter((s) => s.startsAt.getTime() > now)
        .slice(0, 12)
        .map((s) => ({ id: s.id, label: s.label, status: s.status, capacity: s.capacity, used: availability.sessions.find((a) => a.id === s.id)?.used ?? 0 })),
    };
  },
  async sessionInfo(sessionId) {
    const [s] = await getDb()
      .select({ label: sessions.label, edition: editions.slug, editionId: editions.id, capacity: sessions.capacity, status: sessions.status })
      .from(sessions)
      .innerJoin(editions, eq(editions.id, sessions.editionId))
      .where(eq(sessions.id, sessionId));
    if (!s) return null;
    const { getAvailability } = await import('@/server/domain/catalog');
    const used = (await getAvailability(s.editionId)).sessions.find((a) => a.id === sessionId)?.used ?? 0;
    return { label: s.label, edition: s.edition, capacity: s.capacity, status: s.status, used };
  },
  async changeSession(ctx, sessionId, change) {
    const { quickChangeSession } = await import('@/server/domain/catalog');
    const res = await quickChangeSession(ctx, sessionId, change);
    // Posti in più o vendite riaperte possono togliere l'edizione da "esaurita", e viceversa.
    const { syncSoldOut } = await import('@/server/domain/editions/handlers');
    await syncSoldOut(res.edition).catch((error) => log.warn('Ricalcolo esaurito non riuscito', { error: error instanceof Error ? error.name : 'errore' }));
    return res;
  },
});

// ─── Gestione ──────────────────────────────────────────────────────────────────

const COMMANDS = new Set(['/cerca', '/posti']);

/** true se l'aggiornamento era suo. Non lancia: ogni errore diventa una risposta nella chat. */
export async function handleBotAction(update: TgUpdate, deps: BotActionsDeps = defaultDeps()): Promise<boolean> {
  const cq = update.callback_query;
  const m = update.message;
  const isMine = cq ? !!cq.data && (cq.data === 'x' || /^[os]:/.test(cq.data)) : !!m?.text && COMMANDS.has(parseCommand(m.text).cmd);
  if (!isMine) return false;
  try {
    if (cq) await onButton(cq, deps);
    else if (m) await onCommand(m, deps);
  } catch (error) {
    const message = error instanceof DomainError ? (error.message ?? 'Operazione non riuscita.') : 'Qualcosa non è andato. Riprova tra poco o usa l’admin.';
    if (!(error instanceof DomainError)) log.warn('Comando del bot non riuscito', { error: error instanceof Error ? error.message : 'errore' });
    const chatId = cq?.message?.chat.id ?? m?.chat.id;
    if (cq) await deps.api.call('answerCallbackQuery', { callback_query_id: cq.id, text: friendly(error, message), show_alert: true });
    else if (chatId) await deps.api.call('sendMessage', { chat_id: chatId, text: `❌ ${friendly(error, message)}` });
  }
  return true;
}

function friendly(error: unknown, fallback: string): string {
  if (error instanceof DomainError && error.code === 'FORBIDDEN') return 'Il tuo utente dell’admin non ha il permesso per questa operazione.';
  if (error instanceof DomainError && error.code === 'EDITION_ARCHIVED') return 'L’edizione è archiviata: non si modifica.';
  if (error instanceof DomainError && error.code === 'NOT_FOUND') return 'Non trovato: forse è stato tolto dall’admin.';
  return fallback;
}

async function onCommand(m: TgMessage, deps: BotActionsDeps) {
  const chat_id = m.chat.id;
  const send = (text: string, keyboard?: InlineKeyboard) => deps.api.call('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(keyboard ? { reply_markup: keyboard } : {}) });
  const ctx = await deps.actor(m.from?.id);
  if (!ctx) return void (await send(notLinkedMessage(m.from?.id)));
  // L'argomento con le maiuscole originali: i codici d'ordine non sono sensibili, ma i nomi sì per chi legge.
  const raw = (m.text ?? '').trim().replace(/^\S+\s*/, '').trim();
  const { cmd } = parseCommand(m.text ?? '');

  if (cmd === '/cerca') {
    if (raw.length < 3) return void (await send(`ℹ️ ${SEARCH_HELP}`));
    if (!canSomewhere(ctx, 'orders.read')) return void (await send(notAllowedMessage));
    const { rows, total } = await deps.searchOrders(ctx, raw.slice(0, 100));
    const out = ordersMessage(raw.slice(0, 100), rows, total);
    return void (await send(out.text, out.keyboard));
  }

  // /posti
  const report = await deps.editionSeats(ctx, raw.toLowerCase());
  if (typeof report === 'string') return void (await send(report));
  const out = seatsMessage(report);
  await send(out.text, out.keyboard);
}

async function onButton(cq: TgCallback, deps: BotActionsDeps) {
  const m = cq.message;
  const answer = (text?: string, alert = false) => deps.api.call('answerCallbackQuery', { callback_query_id: cq.id, ...(text ? { text, show_alert: alert } : {}) });
  const action = parseAction(cq.data ?? '');
  if (!action || !m) return void (await answer('Bottone non più valido.'));
  if (action.kind === 'cancel') {
    await deps.api.call('editMessageText', { chat_id: m.chat.id, message_id: m.message_id, text: '✖️ Annullato: nessuna modifica.' });
    return void (await answer());
  }
  const ctx = await deps.actor(cq.from.id);
  if (!ctx) return void (await answer('Non sei collegato al bot: chiedi di collegarti in Sistema › Notifiche.', true));

  if (action.kind === 'resend') {
    const code = await deps.orderCode(action.orderId);
    if (!code) return void (await answer('Ordine non trovato.'));
    if (!action.confirmed) {
      await deps.api.call('sendMessage', { chat_id: m.chat.id, parse_mode: 'HTML', text: `📧 Rimando i biglietti dell’ordine <b>${escapeHtml(code)}</b> all’email del cliente?`, reply_markup: CONFIRM(`o:rs!:${action.orderId}`) });
      return void (await answer());
    }
    await deps.resendTickets(ctx, action.orderId);
    await deps.api.call('editMessageText', { chat_id: m.chat.id, message_id: m.message_id, parse_mode: 'HTML', text: `📧 Biglietti dell’ordine <b>${escapeHtml(code)}</b> rimandati all’email del cliente.` });
    return void (await answer('Fatto.'));
  }

  // Posti e vendite di una data
  const s = await deps.sessionInfo(action.sessionId);
  if (!s) return void (await answer('Data non trovata.'));
  if (!can(ctx, 'catalog.edit', { edition: s.edition })) return void (await answer('Il tuo utente dell’admin non può cambiare posti e vendite di questa edizione.', true));
  const what =
    'addCapacity' in action.change
      ? `+${action.change.addCapacity} posti a <b>${escapeHtml(s.label)}</b> (da ${s.capacity ?? '∞'} a ${s.capacity === null ? '∞' : s.capacity + action.change.addCapacity}, venduti ${s.used})`
      : action.change.status === 'closed'
        ? `chiudere le vendite di <b>${escapeHtml(s.label)}</b> (online e in cassa)`
        : `riaprire le vendite di <b>${escapeHtml(s.label)}</b>`;
  if (!action.confirmed) {
    const data = cq.data!.replace(/^(s:[a-z]+)/, '$1!');
    await deps.api.call('sendMessage', { chat_id: m.chat.id, parse_mode: 'HTML', text: `❓ Confermi: ${what}?`, reply_markup: CONFIRM(data) });
    return void (await answer());
  }
  const after = await deps.changeSession(ctx, action.sessionId, action.change);
  const result =
    'addCapacity' in action.change
      ? `✅ ${escapeHtml(after.label)}: ora ${after.capacity} posti (venduti ${s.used}, liberi ${Math.max(0, (after.capacity ?? 0) - s.used)}).`
      : after.status === 'closed'
        ? `🔒 ${escapeHtml(after.label)}: vendite chiuse.`
        : `🔓 ${escapeHtml(after.label)}: di nuovo in vendita.`;
  await deps.api.call('editMessageText', { chat_id: m.chat.id, message_id: m.message_id, parse_mode: 'HTML', text: result });
  await answer('Fatto.');
}
