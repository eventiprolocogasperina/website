import 'server-only';
import { siteUrl } from '@/server/email/send';
import { parseCommand } from '@/server/domain/notifications/bot';
import type { TgUpdate } from '@/server/domain/notifications/news-bot';
import { telegramBotApi, type TelegramBotApi } from '@/server/integrations/telegram-bot-api';

/**
 * `/app`: bottone che apre la Mini App. Telegram apre una web_app da un bottone solo nelle chat private;
 * in un gruppo si risponde dove trovarla. Chi può usarla lo decide poi /api/tg (persona collegata).
 */
export async function handleAppCommand(update: TgUpdate, api: TelegramBotApi = telegramBotApi(), baseUrl = siteUrl()): Promise<boolean> {
  const m = update.message;
  if (!m?.text || parseCommand(m.text).cmd !== '/app') return false;
  const url = `${baseUrl.replace(/\/$/, '')}/tg`;
  if (m.chat.type === 'private') {
    await api.call('sendMessage', { chat_id: m.chat.id, text: '📱 L’app della Pro Loco: oggi, da fare, cerca e crea.', reply_markup: { inline_keyboard: [[{ text: 'Apri l’app', web_app: { url } }]] } });
  } else {
    await api.call('sendMessage', { chat_id: m.chat.id, text: '📱 L’app si apre dalla chat privata con il bot: scrivigli /app oppure tocca il pulsante App in basso a sinistra.' });
  }
  return true;
}
