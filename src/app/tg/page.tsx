import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import { TgApp } from './TgApp';

/*
 * Mini App Telegram della Pro Loco: si apre dal pulsante "App" nella chat con il bot. Fuori da Telegram
 * mostra solo come aprirla: i dati arrivano da /api/tg/*, che verifica sul server chi la sta usando.
 */

export const metadata: Metadata = { title: 'App Pro Loco', robots: { index: false, follow: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, viewportFit: 'cover' };

export default function TelegramAppPage() {
  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />
      <TgApp />
    </>
  );
}
