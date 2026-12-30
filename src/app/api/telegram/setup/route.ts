import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/auth/context';

const BOT_COMMANDS = [
  { command: 'app', description: 'Apri l’app della Pro Loco' },
  { command: 'oggi', description: 'La giornata dell’edizione in corso' },
  { command: 'cerca', description: 'Trova un ordine: codice, email, telefono o nome' },
  { command: 'posti', description: 'Posti per data, con +10/+20 e chiudi/riapri' },
  { command: 'casse', description: 'Turni di cassa aperti e chiusure Z di oggi' },
  { command: 'stats', description: 'Numeri di un’edizione: /stats zuccaland' },
  { command: 'ordini', description: 'Ultimi ordini pagati di un’edizione' },
  { command: 'sospesi', description: 'Cose da sistemare: conclusioni, rimborsi, costi' },
  { command: 'notizia', description: 'Pubblica una notizia sul sito' },
  { command: 'sconto', description: 'Crea un codice sconto a parole, o vedi quanto è usato' },
  { command: 'edizioni', description: 'Elenco delle edizioni' },
  { command: 'stato', description: 'Salute del sito' },
  { command: 'aiuto', description: 'Tutti i comandi' },
];

export async function GET() {
  const denied = await requirePermission('settings.manage');
  if (denied) return denied;
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  // Il bot è uno solo: si collega solo dal sito in produzione, mai da anteprime o da localhost.
  if (process.env.VERCEL_ENV !== 'production') {
    return NextResponse.json({ error: 'Il webhook Telegram si imposta solo dal sito in produzione.' }, { status: 400 });
  }

  if (!botToken || !webhookSecret) {
    return NextResponse.json({ error: 'Errore: TELEGRAM_BOT_TOKEN o TELEGRAM_WEBHOOK_SECRET non sono impostati nelle Environment Variables di Vercel.' }, { status: 400 });
  }

  // L'indirizzo viene dalla configurazione, non dall'header Host della richiesta.
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://prolocogasperina.it';
  const webhookUrl = await finalUrl(`${baseUrl}/api/telegram/webhook`);
  // allowed_updates: i messaggi e i tocchi sui bottoni (anteprima di /notizia). Senza, Telegram
  // terrebbe l'impostazione precedente.
  // Telegram rimanderà secret_token nell'header X-Telegram-Bot-Api-Secret-Token di ogni chiamata.
  const apiUrl = `https://api.telegram.org/bot${botToken}/setWebhook?url=${encodeURIComponent(webhookUrl)}&secret_token=${encodeURIComponent(webhookSecret)}&allowed_updates=${encodeURIComponent(JSON.stringify(['message', 'callback_query']))}`;

  try {
    const response = await fetch(apiUrl);
    const data = await response.json();

    if (data.ok) {
      // Menu dei comandi di Telegram (il tasto "/" nella chat con il bot).
      await fetch(`https://api.telegram.org/bot${botToken}/setMyCommands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commands: BOT_COMMANDS }),
      }).catch(() => null);
      // Pulsante "App" accanto al campo di testo nelle chat private: apre la Mini App (/tg).
      const appUrl = new URL('/tg', webhookUrl).toString();
      const menu = await fetch(`https://api.telegram.org/bot${botToken}/setChatMenuButton`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menu_button: { type: 'web_app', text: 'App', web_app: { url: appUrl } } }),
      })
        .then((r) => r.json())
        .catch(() => null);
      return NextResponse.json({ success: true, message: 'Webhook impostato correttamente', url: webhookUrl, miniApp: menu?.ok ? appUrl : 'pulsante App non impostato' });
    } else {
      return NextResponse.json({ success: false, error: data.description }, { status: 500 });
    }
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

/**
 * Telegram non segue i reindirizzamenti: se il dominio configurato rimanda a un altro (es. senza www →
 * con www), si registra l'indirizzo finale. Si accetta solo un reindirizzamento verso lo stesso sito.
 */
async function finalUrl(url: string): Promise<string> {
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow', cache: 'no-store' });
    const from = new URL(url).hostname.replace(/^www\./, '');
    const to = new URL(res.url);
    return to.protocol === 'https:' && to.hostname.replace(/^www\./, '') === from ? to.toString() : url;
  } catch {
    return url;
  }
}
