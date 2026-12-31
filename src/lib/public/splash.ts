import { z } from 'zod';

/*
 * Schermata d'apertura del sito (auguri di Capodanno, Natale, lancio di un evento): a tutto schermo,
 * chiudibile, con un periodo di validità. Sta in site_settings.splash_screen come JSON e si modifica
 * da Admin › Sito › Schermata d'apertura. Funzioni pure.
 */

export const SPLASH_KEY = 'splash_screen';

export const SPLASH_EFFECTS = ['fuochi', 'semplice'] as const;
export type SplashEffect = (typeof SPLASH_EFFECTS)[number];
export const SPLASH_EFFECT_LABELS: Record<SplashEffect, string> = {
  fuochi: 'Fuochi d’artificio che formano il titolo',
  semplice: 'Solo testo, senza animazione',
};

export const SPLASH_PAGES = ['home', 'tutte'] as const;
export type SplashPages = (typeof SPLASH_PAGES)[number];
export const SPLASH_PAGES_LABELS: Record<SplashPages, string> = { home: 'Solo la homepage', tutte: 'Tutte le pagine pubbliche' };

/** Al massimo 31 giorni: una schermata dimenticata non resta sul sito per mesi. */
export const SPLASH_MAX_DAYS = 31;

const testo = (max: number, msg: string) => z.string().trim().max(max, msg);

export const SplashScreen = z
  .object({
    enabled: z.boolean(),
    effect: z.enum(SPLASH_EFFECTS).default('fuochi'),
    eyebrow: testo(80, 'La riga sopra il titolo: massimo 80 caratteri.').default(''),
    /** Il testo grande. Con i fuochi le scintille lo disegnano: corto, come “2027” o “Auguri”. */
    title: z.string().trim().min(1, 'Scrivi il titolo.').max(14, 'Il titolo va in grande: massimo 14 caratteri.'),
    subtitle: testo(140, 'Il sottotitolo: massimo 140 caratteri.').default(''),
    buttonLabel: z.string().trim().min(1, 'Scrivi il testo del pulsante.').max(30, 'Il pulsante: massimo 30 caratteri.').default('Entra nel sito'),
    /** Pagina del sito a cui porta il pulsante (vuoto = chiude e resta sulla pagina). */
    buttonHref: z
      .string()
      .trim()
      .max(200)
      .regex(/^(\/(?!\/)[a-zA-Z0-9\-/_#?=&.]*)?$/, 'Il collegamento deve essere una pagina del sito, che inizia con /.')
      .default(''),
    from: z.string().datetime({ offset: true }),
    until: z.string().datetime({ offset: true }),
    seconds: z.number().int().min(5, 'Almeno 5 secondi.').max(30, 'Al massimo 30 secondi.').default(15),
    /** true = a ogni visita; false = una volta per sessione del browser. */
    everyVisit: z.boolean().default(true),
    pages: z.enum(SPLASH_PAGES).default('home'),
  })
  .refine((s) => Date.parse(s.until) > Date.parse(s.from), { message: 'La fine deve venire dopo l’inizio.', path: ['until'] })
  .refine((s) => Date.parse(s.until) - Date.parse(s.from) <= SPLASH_MAX_DAYS * 86_400_000, {
    message: `Al massimo ${SPLASH_MAX_DAYS} giorni.`,
    path: ['until'],
  });
export type SplashScreen = z.infer<typeof SplashScreen>;
export type SplashScreenInput = z.input<typeof SplashScreen>;

/** Finché da admin non si salva niente: gli auguri di Capodanno 2027, per tutto il 1° gennaio (ora di Roma). */
export const DEFAULT_SPLASH: SplashScreen = {
  enabled: true,
  effect: 'fuochi',
  eyebrow: 'Pro Loco Gasperina vi augura buon anno',
  title: '2027',
  subtitle: 'A un anno pieno di nuove emozioni',
  buttonLabel: 'Entra nel sito',
  buttonHref: '',
  from: '2027-01-01T00:00:00+01:00',
  until: '2027-01-02T00:00:00+01:00',
  seconds: 15,
  everyVisit: true,
  pages: 'home',
};

/** Il valore salvato; senza riga quello predefinito; null se il JSON è rovinato. */
export function parseSplash(raw: string | null | undefined): SplashScreen | null {
  if (raw == null) return DEFAULT_SPLASH;
  try {
    const parsed = SplashScreen.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const isSplashActive = (s: SplashScreen | null, now = Date.now()): s is SplashScreen =>
  !!s && s.enabled && Date.parse(s.from) <= now && now < Date.parse(s.until);

/** Pagine in cui la schermata non compare mai: aree dello staff, cassa, scanner, Mini App, tombola. */
export const hideSplashOn = (pathname: string | null) => !pathname || /^\/(admin|cassa|cashier|scanner|tg|tombola|abbina|login|paga|acquista)(\/|$)/.test(pathname);

/** Il parametro che la mostra subito, anche spenta o fuori periodo: /?schermata=anteprima */
export const SPLASH_PREVIEW_PARAM = 'schermata';
