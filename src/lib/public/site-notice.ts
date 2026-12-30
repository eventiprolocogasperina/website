import { z } from 'zod';

/*
 * Avviso rapido in cima al sito ("Evento rinviato per pioggia"), scritto dalla Mini App Telegram.
 * Sta in site_settings.site_notice come JSON; sparisce da solo alla scadenza. Funzioni pure.
 */

export const SITE_NOTICE_KEY = 'site_notice';
export const SITE_NOTICE_TONES = ['info', 'warning', 'danger'] as const;
export type SiteNoticeTone = (typeof SITE_NOTICE_TONES)[number];
export const SITE_NOTICE_TONE_LABELS: Record<SiteNoticeTone, string> = { info: 'Informazione', warning: 'Attenzione', danger: 'Urgente' };

/** Al massimo una settimana: un avviso dimenticato non resta sul sito per mesi. */
export const SITE_NOTICE_MAX_HOURS = 7 * 24;

export const SiteNotice = z.object({
  text: z.string().trim().min(3, 'Scrivi il testo dell’avviso.').max(200, 'Massimo 200 caratteri: è una riga in cima al sito.'),
  /** Pagina del sito a cui porta il tocco (solo percorsi interni, es. /zuccaland). */
  href: z
    .string()
    .trim()
    .max(200)
    .regex(/^(\/(?!\/)[a-zA-Z0-9\-/_#?=&.]*)?$/, 'Il collegamento deve essere una pagina del sito, che inizia con /.')
    .nullish()
    .transform((v) => v || null),
  tone: z.enum(SITE_NOTICE_TONES).default('warning'),
  until: z.string().datetime({ offset: true }),
  by: z.string().max(80).nullish(),
  at: z.string().datetime({ offset: true }).nullish(),
});
export type SiteNotice = z.infer<typeof SiteNotice>;

export function parseSiteNotice(raw: string | null | undefined): SiteNotice | null {
  if (!raw) return null;
  try {
    const parsed = SiteNotice.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const isNoticeActive = (n: SiteNotice | null, now = Date.now()): n is SiteNotice => !!n && Date.parse(n.until) > now;

/** Pagine in cui l'avviso non compare: aree dello staff, cassa, scanner, Mini App, tombola. */
export const hideNoticeOn = (pathname: string | null) => !pathname || /^\/(admin|cassa|cashier|scanner|tg|tombola|abbina)(\/|$)/.test(pathname);
