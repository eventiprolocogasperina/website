import 'server-only';
import { eq, like } from 'drizzle-orm';
import { v2 as cloudinary } from 'cloudinary';
import { getDb } from '@/server/db/client';
import { news } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { getSettings } from '@/server/domain/settings';
import { siteUrl } from '@/server/email/send';
import { telegramBotApi, type TelegramBotApi } from '@/server/integrations/telegram-bot-api';
import { log } from '@/server/log';
import { refreshPublicCacheFromRoute } from '@/server/public/cache';
import { escapeHtml } from './messages';

/*
 * Notizie pubblicate dal bot Telegram.
 *
 * 1. Una persona abilitata (Sistema › Notifiche › "Chi può pubblicare notizie", per ID utente Telegram)
 *    manda al bot `/notizia` seguito da titolo (prima riga) e testo, oppure una foto con questa didascalia.
 * 2. Il bot risponde con l'anteprima (stessa foto, titolo e testo) e i bottoni Pubblica / In evidenza / Annulla.
 * 3. Al tocco di Pubblica la foto va su Cloudinary, la notizia entra nella tabella `news` come dall'admin,
 *    la cache del sito pubblico si svuota e il bot risponde con il link.
 *
 * Niente tabella per le bozze: la bozza è il messaggio di anteprima stesso, che Telegram rimanda con il
 * tocco del bottone. L'ID della notizia viene da chat e messaggio, quindi un doppio tocco non la duplica.
 */

export const NEWS_COMMAND = '/notizia';
export const NEWS_FOLDER = 'pro-loco-gasperina/notizie';
const TITLE_MAX = 150;
const CALLBACK = { publish: 'notizia:pubblica', featured: 'notizia:evidenza', cancel: 'notizia:annulla' } as const;

export const NEWS_HELP =
  `📰 <b>Pubblicare una notizia</b>\n\n` +
  `Scrivi <code>/notizia</code>, poi il titolo sulla stessa riga e il testo dalla riga sotto.\n` +
  `Con una foto di copertina: manda la foto e metti lo stesso testo nella didascalia.\n` +
  `Ti mostro l’anteprima e pubblico solo quando tocchi <b>Pubblica</b>.`;

// ---------------------------------------------------------------------------------------------------
// Testo

export type NewsDraft = { title: string; content: string };

/** Il messaggio comincia con /notizia (anche /notizia@nomebot)? */
export function isNewsCommand(text: string | undefined | null): boolean {
  const first = (text ?? '').trimStart().split(/\s/, 1)[0] ?? '';
  return first.split('@')[0].toLowerCase() === NEWS_COMMAND;
}

/** Toglie /notizia dall'inizio, se c'è. */
export function stripCommand(text: string): string {
  return isNewsCommand(text) ? text.trimStart().replace(/^\S+[ \t]*/, '') : text;
}

/** Titolo = prima riga non vuota, testo = il resto. */
export function parseNewsDraft(raw: string): NewsDraft | { error: string } {
  const lines = stripCommand(raw).replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  const title = (lines.shift() ?? '').trim().replace(/\s+/g, ' ');
  const content = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!title) return { error: 'Manca il titolo.' };
  if (title.length > TITLE_MAX) return { error: `Il titolo (la prima riga) è troppo lungo: al massimo ${TITLE_MAX} caratteri.` };
  if (!content) return { error: 'Manca il testo: scrivilo dalla seconda riga in giù.' };
  return { title, content };
}

/** Slug come quello dell'admin, senza accenti. */
export function slugify(title: string): string {
  const s = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '')
    .slice(0, 80)
    .replace(/-$/, '');
  return s || 'notizia';
}

/** Primo slug libero: `base`, poi `base-2`, `base-3`… */
export function firstFreeSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** Anteprima in HTML: titolo in grassetto, riga vuota, testo. Tornando indietro dà lo stesso testo. */
export const previewText = (d: NewsDraft) => `<b>${escapeHtml(d.title)}</b>\n\n${escapeHtml(d.content)}`;

const KEYBOARD = {
  inline_keyboard: [
    [
      { text: '✅ Pubblica', callback_data: CALLBACK.publish },
      { text: '⭐ Pubblica in evidenza', callback_data: CALLBACK.featured },
    ],
    [{ text: '✖️ Annulla', callback_data: CALLBACK.cancel }],
  ],
};

// ---------------------------------------------------------------------------------------------------
// Tipi minimi degli aggiornamenti Telegram

type TgUser = { id: number; first_name?: string };
type TgPhoto = { file_id: string; file_size?: number };
export type TgMessage = {
  message_id: number;
  chat: { id: number; type?: string };
  from?: TgUser;
  text?: string;
  caption?: string;
  photo?: TgPhoto[];
  document?: { file_id: string; mime_type?: string; file_size?: number };
};
export type TgCallback = { id: string; from: TgUser; data?: string; message?: TgMessage };
export type TgUpdate = { message?: TgMessage; callback_query?: TgCallback };

/** La foto del messaggio: la più grande, oppure un'immagine mandata come file (qualità piena). */
export function photoOf(m: TgMessage): { fileId: string; asDocument: boolean } | null {
  if (m.photo?.length) return { fileId: m.photo[m.photo.length - 1].file_id, asDocument: false };
  if (m.document && m.document.mime_type?.startsWith('image/')) return { fileId: m.document.file_id, asDocument: true };
  return null;
}

// ---------------------------------------------------------------------------------------------------
// Dipendenze (sostituibili nei test)

export type NewsRow = { id: string; slug: string; title: string; coverImage: string | null; content: string; featured: boolean; author: string | null };

export type NewsBotDeps = {
  api: TelegramBotApi;
  /** Persone abilitate: ID utente Telegram → nome. */
  publishers(): Promise<Map<string, string>>;
  findById(id: string): Promise<{ slug: string } | null>;
  slugsLike(base: string): Promise<string[]>;
  insert(row: NewsRow): Promise<boolean>;
  uploadPhoto(data: Buffer, publicId: string): Promise<string>;
  afterPublish(row: NewsRow, by: string): Promise<void>;
  baseUrl(): string;
};

const defaultDeps = (): NewsBotDeps => ({
  api: telegramBotApi(),
  async publishers() {
    const s = await getSettings('telegram');
    return new Map(s.telegram_news_publishers.map((p) => [p.id, p.label || 'Telegram']));
  },
  async findById(id) {
    const [row] = await getDb().select({ slug: news.slug }).from(news).where(eq(news.id, id)).limit(1);
    return row ?? null;
  },
  async slugsLike(base) {
    const rows = await getDb().select({ slug: news.slug }).from(news).where(like(news.slug, `${base}%`));
    return rows.map((r) => r.slug);
  },
  async insert(row) {
    const res = await getDb()
      .insert(news)
      .values({ ...row, publishedAt: new Date().toISOString() })
      .onConflictDoNothing()
      .returning({ id: news.id });
    return res.length > 0;
  },
  async uploadPhoto(data, publicId) {
    const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
    if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) throw new Error('Cloudinary non configurato');
    cloudinary.config({ cloud_name: CLOUDINARY_CLOUD_NAME, api_key: CLOUDINARY_API_KEY, api_secret: CLOUDINARY_API_SECRET });
    const res = await cloudinary.uploader.upload(`data:image/jpeg;base64,${data.toString('base64')}`, {
      folder: NEWS_FOLDER,
      public_id: publicId,
      overwrite: true,
      resource_type: 'image',
    });
    return res.secure_url;
  },
  async afterPublish(row, by) {
    refreshPublicCacheFromRoute();
    await audit(getDb(), null, 'news.published_from_telegram', {
      entityType: 'news',
      entityId: row.id,
      after: { slug: row.slug, title: row.title, featured: row.featured, coverImage: row.coverImage, by },
    });
  },
  baseUrl: siteUrl,
});

// ---------------------------------------------------------------------------------------------------
// Gestione degli aggiornamenti

/**
 * Gestisce /notizia e i suoi bottoni. Restituisce true se l'aggiornamento era suo (il webhook allora
 * non prova gli altri comandi). Non lancia: ogni errore diventa una risposta nella chat.
 */
export async function handleNewsUpdate(update: TgUpdate, deps: NewsBotDeps = defaultDeps()): Promise<boolean> {
  try {
    if (update.callback_query?.data?.startsWith('notizia:')) {
      await onButton(update.callback_query, deps);
      return true;
    }
    const m = update.message;
    if (m && isNewsCommand(m.text ?? m.caption)) {
      await onCommand(m, deps);
      return true;
    }
    return false;
  } catch (error) {
    log.warn('Notizia da Telegram non riuscita', { error: error instanceof Error ? error.message : 'errore' });
    const chatId = update.callback_query?.message?.chat.id ?? update.message?.chat.id;
    if (chatId) await deps.api.call('sendMessage', { chat_id: chatId, text: '❌ Qualcosa non è andato. Riprova tra poco, oppure pubblica dall’admin (Sito › Notizie).' });
    if (update.callback_query) await deps.api.call('answerCallbackQuery', { callback_query_id: update.callback_query.id });
    return true;
  }
}

async function onCommand(m: TgMessage, deps: NewsBotDeps): Promise<void> {
  const chat_id = m.chat.id;
  const userId = m.from ? String(m.from.id) : '';
  if (!userId || !(await deps.publishers()).has(userId)) {
    // L'ID serve a chi gestisce il sito per abilitare la persona: non è un dato riservato.
    await deps.api.call('sendMessage', {
      chat_id,
      parse_mode: 'HTML',
      text: `🔒 Non sei abilitato a pubblicare notizie.\nPer abilitarti, in admin: Sistema › Notifiche › Chi può pubblicare notizie, con questo ID: <code>${escapeHtml(userId || '?')}</code>`,
    });
    return;
  }
  const raw = (m.text ?? m.caption ?? '').trim();
  if (!stripCommand(raw).trim()) {
    await deps.api.call('sendMessage', { chat_id, parse_mode: 'HTML', text: NEWS_HELP });
    return;
  }
  const draft = parseNewsDraft(raw);
  if ('error' in draft) {
    await deps.api.call('sendMessage', { chat_id, parse_mode: 'HTML', text: `⚠️ ${escapeHtml(draft.error)}\n\n${NEWS_HELP}` });
    return;
  }
  const photo = photoOf(m);
  const caption = previewText(draft);
  if (photo && caption.length > 1024) {
    // Non succede con le didascalie di Telegram (max 1024), ma un'immagine mandata come file con testo lungo sì.
    await deps.api.call('sendMessage', { chat_id, text: '⚠️ Con la foto il testo può essere lungo al massimo 1024 caratteri. Accorcialo oppure pubblica dall’admin.' });
    return;
  }
  if (photo) {
    await deps.api.call(photo.asDocument ? 'sendDocument' : 'sendPhoto', {
      chat_id,
      [photo.asDocument ? 'document' : 'photo']: photo.fileId,
      caption,
      parse_mode: 'HTML',
      reply_markup: KEYBOARD,
    });
  } else {
    await deps.api.call('sendMessage', { chat_id, text: caption, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: KEYBOARD });
  }
}

async function onButton(cq: TgCallback, deps: NewsBotDeps): Promise<void> {
  const answer = (text?: string) => deps.api.call('answerCallbackQuery', { callback_query_id: cq.id, ...(text ? { text } : {}) });
  const by = (await deps.publishers()).get(String(cq.from.id));
  if (!by) {
    await answer('Non sei abilitato a pubblicare notizie.');
    return;
  }
  const m = cq.message;
  if (!m) {
    await answer('Anteprima troppo vecchia: rimanda la notizia.');
    return;
  }
  const removeButtons = () => deps.api.call('editMessageReplyMarkup', { chat_id: m.chat.id, message_id: m.message_id, reply_markup: { inline_keyboard: [] } });

  if (cq.data === CALLBACK.cancel) {
    await removeButtons();
    await answer('Notizia annullata.');
    await deps.api.call('sendMessage', { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: '✖️ Annullata: non è stata pubblicata.' });
    return;
  }
  if (cq.data !== CALLBACK.publish && cq.data !== CALLBACK.featured) {
    await answer();
    return;
  }

  const id = `tg-${String(m.chat.id).replace('-', 'g')}-${m.message_id}`;
  const existing = await deps.findById(id);
  if (existing) {
    await removeButtons();
    await answer('Già pubblicata.');
    return;
  }
  const draft = parseNewsDraft(m.text ?? m.caption ?? '');
  if ('error' in draft) {
    await answer(draft.error);
    return;
  }
  // Il bottone mostra subito che sta lavorando: il caricamento della foto può durare qualche secondo.
  await answer('Pubblico…');

  let coverImage: string | null = null;
  const photo = photoOf(m);
  if (photo) {
    const data = await deps.api.download(photo.fileId);
    if (!data) {
      await deps.api.call('sendMessage', { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: '❌ Non riesco a scaricare la foto da Telegram. Riprova a toccare Pubblica tra poco.' });
      return;
    }
    coverImage = await deps.uploadPhoto(data, id);
  }

  const slug = firstFreeSlug(slugify(draft.title), await deps.slugsLike(slugify(draft.title)));
  const row: NewsRow = { id, slug, title: draft.title, content: draft.content, coverImage, featured: cq.data === CALLBACK.featured, author: 'Pro Loco Gasperina' };
  const inserted = await deps.insert(row);
  await removeButtons();
  if (!inserted) return; // Un altro tocco l'ha appena pubblicata.
  await deps.afterPublish(row, by);
  const url = `${deps.baseUrl()}/notizie/${slug}`;
  await deps.api.call('sendMessage', {
    chat_id: m.chat.id,
    reply_to_message_id: m.message_id,
    parse_mode: 'HTML',
    text: `✅ Pubblicata${row.featured ? ' in evidenza' : ''}: ${escapeHtml(url)}\nPer modificarla o toglierla: admin › Sito › Notizie.`,
  });
}
