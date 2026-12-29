import 'server-only';
import { log } from '@/server/log';

/**
 * Chiamate al Bot API di Telegram oltre al semplice invio di testo (`telegram.ts`): foto con bottoni,
 * risposta ai bottoni, scaricamento dei file inviati al bot. Senza TELEGRAM_BOT_TOKEN non parte
 * nulla. Il token non finisce mai nei log né in URL passati ad altri servizi (§18.8): i file si
 * scaricano qui e si caricano su Cloudinary come dati.
 */
export type TelegramBotApi = {
  /** Esegue un metodo del Bot API; restituisce `result` o null se non è andato. */
  call(method: string, body: Record<string, unknown>): Promise<unknown>;
  /** Scarica un file inviato al bot (al massimo 20 MB, limite di Telegram). */
  download(fileId: string): Promise<Buffer | null>;
};

const API = 'https://api.telegram.org';

const httpApi: TelegramBotApi = {
  async call(method, body) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (process.env.VERCEL_ENV === 'preview' && process.env.PREVIEW_ALLOW_TELEGRAM !== '1') return null;
    if (!token) return null;
    try {
      const res = await fetch(`${API}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; result?: unknown } | null;
      if (!res.ok || !data?.ok) {
        log.warn('Chiamata Telegram non riuscita', { method, status: res.status });
        return null;
      }
      return data.result ?? true;
    } catch (error) {
      log.warn('Chiamata Telegram non riuscita', { method, error: error instanceof Error ? error.name : 'errore' });
      return null;
    }
  },
  async download(fileId) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return null;
    const file = (await this.call('getFile', { file_id: fileId })) as { file_path?: string } | null;
    if (!file?.file_path) return null;
    try {
      const res = await fetch(`${API}/file/bot${token}/${file.file_path}`);
      if (!res.ok) {
        log.warn('Download del file Telegram non riuscito', { status: res.status });
        return null;
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      log.warn('Download del file Telegram non riuscito', { error: error instanceof Error ? error.name : 'errore' });
      return null;
    }
  },
};

let current: TelegramBotApi = httpApi;

export const telegramBotApi = (): TelegramBotApi => current;

/** Solo per i test: sostituisce il client (null = quello vero). */
export function setTelegramBotApi(api: TelegramBotApi | null): void {
  current = api ?? httpApi;
}
