import 'server-only';
import { eq, ne } from 'drizzle-orm';
import { formatDate, formatDateTime, romeDateKey } from '@/lib/dates';
import { isDiscountCommand, parseDiscountRequest, type DiscountDraft, type EditionOption } from '@/lib/discounts/quick';
import { formatMoney } from '@/lib/money';
import type { Ctx } from '@/server/auth/context-shared';
import { can, canSomewhere } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { discountsV2, editions } from '@/server/db/schema';
import { saveDiscount } from '@/server/domain/catalog';
import { getDiscountUsage } from '@/server/domain/discounts/usage';
import { DomainError } from '@/server/domain/errors';
import { siteUrl } from '@/server/email/send';
import { telegramBotApi, type TelegramBotApi } from '@/server/integrations/telegram-bot-api';
import { log } from '@/server/log';
import { notAllowedMessage, notLinkedMessage, telegramCtx } from './bot-users';
import { escapeHtml } from './messages';
import type { TgCallback, TgMessage, TgUpdate } from './news-bot';
import { runningEditions } from './reports';

/*
 * Codici sconto dal bot Telegram, scritti a parole.
 *
 *   /sconto 10% zuccaland 50 usi fino al 31 ottobre
 *   /sconto SPONSORBAR 5 euro assaggia una volta
 *   /sconto ZUCCA10            → quante volte è stato usato (se il codice esiste già)
 *
 * Il testo lo legge parseDiscountRequest (src/lib/discounts/quick.ts, condiviso con la Mini App): capisce importo o percentuale, edizione (basta una parte del nome; senza, quella in corso se è
 * una sola), numero di utilizzi, date "dal … al …" e il codice (una parola in MAIUSCOLO; senza, lo
 * inventa). Risponde con l'anteprima e crea il codice solo al tocco di "Crea", con i permessi del
 * proprio utente dell'admin (catalog.edit sull'edizione) e la stessa funzione dell'admin, quindi con le
 * stesse regole e lo stesso registro attività. Come per /notizia, la bozza è il messaggio di anteprima:
 * al tocco si rilegge da lì, senza tabelle in più. Un secondo tocco trova il codice già creato.
 */

const CALLBACK = { create: 'sconto:crea', cancel: 'sconto:annulla' } as const;

export const DISCOUNT_HELP =
  `🏷 <b>Creare un codice sconto</b>\n\n` +
  `Scrivi <code>/sconto</code> e cosa vuoi, a parole. Esempi:\n` +
  `▪️ <code>/sconto 10% zuccaland 50 usi fino al 31 ottobre</code>\n` +
  `▪️ <code>/sconto SPONSORBAR 5 euro assaggia una volta</code>\n` +
  `▪️ <code>/sconto 20% natale dal 1/12 al 24/12</code>\n\n` +
  `Capisco: percentuale o euro, l’edizione (basta una parte del nome), quante volte si può usare, dal/al, e il codice se lo scrivi in MAIUSCOLO (altrimenti lo invento io).\n` +
  `Ti mostro l’anteprima e lo creo solo quando tocchi <b>Crea</b>.\n\n` +
  `Per sapere quante volte è stato usato un codice: <code>/sconto CODICE</code>.`;

// ─── Testi del bot ───────────────────────────────────────────────────────────

const valueText = (d: Pick<DiscountDraft, 'kind' | 'value'>) => (d.kind === 'percent' ? `${d.value}%` : formatMoney(d.value));
const dayText = (key: string) => formatDate(`${key}T12:00:00Z`, 'short');

/** Anteprima. Le righe "Chiave: valore" si rileggono con draftFromPreview al tocco di Crea. */
export function previewText(d: DiscountDraft): string {
  const validity =
    d.validFrom && d.validUntil ? `dal ${dayText(d.validFrom)} al ${dayText(d.validUntil)}` : d.validFrom ? `dal ${dayText(d.validFrom)}` : d.validUntil ? `fino al ${dayText(d.validUntil)}` : 'sempre';
  return (
    `🏷 <b>Nuovo codice sconto</b>\n\n` +
    `Codice: <code>${escapeHtml(d.code)}</code>${d.generated ? ' <i>(inventato da me)</i>' : ''}\n` +
    `Sconto: −${escapeHtml(valueText(d))} su tutto il carrello\n` +
    `Edizione: ${escapeHtml(d.edition.title)} [${escapeHtml(d.edition.slug)}]\n` +
    `Utilizzi: ${d.maxUses ? `al massimo ${d.maxUses}` : 'senza limite'}\n` +
    `Valido: ${validity}` +
    (d.validFrom ? ` [${d.validFrom}` : ' [') +
    `→${d.validUntil ?? ''}]\n\n` +
    `<i>Per limitarlo a certi prodotti o cambiarlo dopo: admin › catalogo dell’edizione › Codici sconto.</i>`
  );
}

/** La bozza riletta dal testo dell'anteprima (Telegram lo rimanda senza HTML). */
export function draftFromPreview(text: string): Omit<DiscountDraft, 'edition' | 'generated'> & { editionSlug: string } | null {
  const line = (k: string) => text.match(new RegExp(`^${k}: (.+)$`, 'm'))?.[1]?.trim() ?? null;
  const code = line('Codice')?.split(' ')[0];
  const value = line('Sconto')?.match(/^−\s*(\d+)%|^−\s*([\d.]+(?:,\d{2})?)\s*€/);
  const editionSlug = line('Edizione')?.match(/\[([a-z0-9-]+)\]$/)?.[1];
  const uses = line('Utilizzi');
  const dates = line('Valido')?.match(/\[(\d{4}-\d{2}-\d{2})?→(\d{4}-\d{2}-\d{2})?\]$/);
  if (!code || !value || !editionSlug || !uses || !dates) return null;
  const kind = value[1] ? 'percent' : 'fixed';
  const amount = value[1] ? +value[1] : Math.round(parseFloat(value[2].replace(/\./g, '').replace(',', '.')) * 100);
  return {
    code,
    kind,
    value: amount,
    editionSlug,
    maxUses: /(\d+)/.test(uses) ? +uses.match(/(\d+)/)![1] : null,
    validFrom: dates[1] ?? null,
    validUntil: dates[2] ?? null,
  };
}

/** Risposta a "/sconto CODICE": solo numeri e date, nessun nome (§18.11). */
export function usageText(u: { code: string; editionTitle: string | null; uses: number; maxUses: number | null; legacyUses: number; notCounted: number; discountCents: number; lastUsedAt: string | null; active: boolean }, url: string): string {
  return (
    `🏷 <b>${escapeHtml(u.code)}</b>${u.active ? '' : ' (disattivato)'} · ${escapeHtml(u.editionTitle ?? 'tutte le edizioni')}\n\n` +
    `Usato <b>${u.uses}</b> ${u.uses === 1 ? 'volta' : 'volte'}${u.maxUses ? ` su ${u.maxUses}` : ''}${u.legacyUses ? ` (più ${u.legacyUses} del sistema di prima)` : ''}\n` +
    `Sconti concessi: ${formatMoney(u.discountCents)}\n` +
    `Ultimo utilizzo: ${u.lastUsedAt ? formatDateTime(u.lastUsedAt) : 'mai'}\n` +
    (u.notCounted ? `Ordini non pagati con il codice: ${u.notCounted}\n` : '') +
    `\nChi l’ha usato e in quali ordini: ${escapeHtml(url)}`
  );
}

// ─── Dipendenze (sostituibili nei test) ──────────────────────────────────────

export type DiscountBotDeps = {
  api: TelegramBotApi;
  actor(telegramUserId: number | undefined): Promise<Ctx | null>;
  editions(): Promise<EditionOption[]>;
  running(): Promise<EditionOption[]>;
  findCode(code: string): Promise<{ id: string } | null>;
  usage(ctx: Ctx, id: string): Promise<Parameters<typeof usageText>[0]>;
  create(ctx: Ctx, slug: string, d: { code: string; kind: 'percent' | 'fixed'; value: number; maxUses: number | null; validFrom: string | null; validUntil: string | null }): Promise<{ id: string }>;
  today(): string;
  baseUrl(): string;
};

const defaultDeps = (): DiscountBotDeps => ({
  api: telegramBotApi(),
  actor: telegramCtx,
  editions: () =>
    getDb().select({ slug: editions.slug, title: editions.title, status: editions.status, startsAt: editions.startsAt }).from(editions).where(ne(editions.status, 'archived')),
  running: runningEditions,
  async findCode(code) {
    const [row] = await getDb().select({ id: discountsV2.id }).from(discountsV2).where(eq(discountsV2.code, code)).limit(1);
    return row ?? null;
  },
  async usage(ctx, id) {
    const { discount } = await getDiscountUsage(ctx, id, { edition: null, from: null, to: null });
    return discount;
  },
  create: (ctx, slug, d) => saveDiscount(ctx, slug, null, { ...d, appliesToProductIds: [], active: true }),
  today: () => romeDateKey(new Date()),
  baseUrl: siteUrl,
});

const KEYBOARD = { inline_keyboard: [[{ text: '✅ Crea', callback_data: CALLBACK.create }, { text: '✖️ Annulla', callback_data: CALLBACK.cancel }]] };

// ─── Gestione degli aggiornamenti ─────────────────────────────────────────────

/** Gestisce /sconto e i suoi bottoni; true se l'aggiornamento era suo. Non lancia. */
export async function handleDiscountUpdate(update: TgUpdate, deps: DiscountBotDeps = defaultDeps()): Promise<boolean> {
  const cq = update.callback_query;
  const m = update.message;
  const mine = cq ? !!cq.data?.startsWith('sconto:') : isDiscountCommand(m?.text);
  if (!mine) return false;
  try {
    if (cq) await onButton(cq, deps);
    else if (m) await onCommand(m, deps);
  } catch (error) {
    const known = error instanceof DomainError;
    if (!known) log.warn('Codice sconto da Telegram non riuscito', { error: error instanceof Error ? error.message : 'errore' });
    const text =
      known && error.code === 'FORBIDDEN'
        ? 'Il tuo utente dell’admin non può creare codici per questa edizione.'
        : known && error.code === 'EDITION_ARCHIVED'
          ? 'L’edizione è archiviata: non si modifica.'
          : known && error.message
            ? error.message
            : 'Qualcosa non è andato. Riprova tra poco o crea il codice dall’admin.';
    const chatId = cq?.message?.chat.id ?? m?.chat.id;
    if (cq) await deps.api.call('answerCallbackQuery', { callback_query_id: cq.id, text, show_alert: true });
    else if (chatId) await deps.api.call('sendMessage', { chat_id: chatId, text: `❌ ${text}` });
  }
  return true;
}

async function onCommand(m: TgMessage, deps: DiscountBotDeps) {
  const chat_id = m.chat.id;
  const send = (text: string, extra: Record<string, unknown> = {}) => deps.api.call('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  const ctx = await deps.actor(m.from?.id);
  if (!ctx) return void (await send(notLinkedMessage(m.from?.id)));
  if (!canSomewhere(ctx, 'catalog.edit')) return void (await send(notAllowedMessage));
  const raw = (m.text ?? '').trim().replace(/^\S+\s*/, '').trim();
  if (!raw) return void (await send(DISCOUNT_HELP));

  // Solo un codice: quante volte è stato usato.
  if (/^[A-Za-z0-9_-]{3,30}$/.test(raw)) {
    const found = await deps.findCode(raw.toUpperCase());
    if (found) {
      if (!can(ctx, 'catalog.edit') && !can(ctx, 'orders.read')) return void (await send(notAllowedMessage));
      return void (await send(usageText(await deps.usage(ctx, found.id), `${deps.baseUrl()}/admin/sconti/${found.id}`)));
    }
  }

  const [rows, running] = await Promise.all([deps.editions(), deps.running()]);
  const draft = parseDiscountRequest(m.text ?? '', rows, { today: deps.today(), fallback: running.length === 1 ? running[0] : null });
  if ('error' in draft) return void (await send(`⚠️ ${escapeHtml(draft.error)}\n\n${DISCOUNT_HELP}`));
  if (!can(ctx, 'catalog.edit', { edition: draft.edition.slug })) return void (await send('🔒 Il tuo utente dell’admin non può creare codici per questa edizione.'));
  if (await deps.findCode(draft.code)) return void (await send(`⚠️ Il codice <code>${escapeHtml(draft.code)}</code> esiste già. Scegline un altro, oppure scrivi <code>/sconto ${escapeHtml(draft.code)}</code> per vedere quante volte è stato usato.`));
  await send(previewText(draft), { reply_markup: KEYBOARD });
}

async function onButton(cq: TgCallback, deps: DiscountBotDeps) {
  const answer = (text?: string, alert = false) => deps.api.call('answerCallbackQuery', { callback_query_id: cq.id, ...(text ? { text, show_alert: alert } : {}) });
  const m = cq.message;
  if (!m) return void (await answer('Anteprima troppo vecchia: rimanda il comando.'));
  const removeButtons = () => deps.api.call('editMessageReplyMarkup', { chat_id: m.chat.id, message_id: m.message_id, reply_markup: { inline_keyboard: [] } });
  if (cq.data === CALLBACK.cancel) {
    await removeButtons();
    await answer('Annullato.');
    return void (await deps.api.call('sendMessage', { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: '✖️ Annullato: il codice non è stato creato.' }));
  }
  if (cq.data !== CALLBACK.create) return void (await answer());

  const ctx = await deps.actor(cq.from.id);
  if (!ctx) return void (await answer('Non sei collegato al bot: chiedi di collegarti in Sistema › Notifiche.', true));
  const d = draftFromPreview(m.text ?? '');
  if (!d) return void (await answer('Non riesco a rileggere l’anteprima: rimanda il comando.', true));
  if (!can(ctx, 'catalog.edit', { edition: d.editionSlug })) return void (await answer('Il tuo utente dell’admin non può creare codici per questa edizione.', true));

  const existing = await deps.findCode(d.code);
  if (existing) {
    await removeButtons();
    return void (await answer('Questo codice esiste già.', true));
  }
  const { editionSlug, ...values } = d;
  const { id } = await deps.create(ctx, editionSlug, values);
  await removeButtons();
  await answer('Creato.');
  await deps.api.call('sendMessage', {
    chat_id: m.chat.id,
    reply_to_message_id: m.message_id,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    text: `✅ Codice <code>${escapeHtml(d.code)}</code> creato e già attivo.\nPer vedere chi lo usa: <code>/sconto ${escapeHtml(d.code)}</code> oppure ${escapeHtml(`${deps.baseUrl()}/admin/sconti/${id}`)}`,
  });
}
