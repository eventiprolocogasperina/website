import { z } from 'zod';
import { assetPath } from '@/lib/edition-theme';

// Impostazioni dell'email dei biglietti di un'edizione (30-12-2026): foto in testa, consigli
// "Prima di venire" e un PDF da allegare (es. il menu di Assaggia e Passeggia). Stanno in
// editions.module_settings sotto una chiave che non è un modulo, come `_setup`: niente migrazione,
// e "parti dall'edizione precedente" le copia insieme al resto.

export const TICKET_EMAIL_KEY = '_ticketEmail';
export const MAX_TIPS = 4;

/** Indirizzo del sito (/…) o https: come i loghi del format. */
const url = z
  .string()
  .trim()
  .max(300)
  .transform((v, c) => {
    if (!v) return null;
    const ok = assetPath(v);
    if (!ok) c.addIssue({ code: 'custom', message: 'Indirizzo non valido: usa un file caricato o un percorso del sito.' });
    return ok;
  });

export const TicketTip = z.object({
  icon: z.string().trim().max(8).default(''),
  title: z.string().trim().min(1, 'Scrivi un titolo').max(60),
  text: z.string().trim().max(240).default(''),
});
export type TicketTip = z.infer<typeof TicketTip>;

export const TicketEmailInput = z.object({
  cover: url.nullable().default(null),
  tips: z.array(TicketTip).max(MAX_TIPS, `Al massimo ${MAX_TIPS} consigli`).default([]),
  attachment: z
    .object({ label: z.string().trim().min(1, 'Scrivi il nome del pulsante').max(40), url: url.pipe(z.string({ message: 'Carica il PDF' })) })
    .nullable()
    .default(null),
});
export type TicketEmailSettings = z.output<typeof TicketEmailInput>;

const EMPTY: TicketEmailSettings = { cover: null, tips: [], attachment: null };

/** Legge le impostazioni senza fidarsi: valori non validi tornano vuoti, l'email parte comunque. */
export function readTicketEmail(moduleSettings: Record<string, unknown> | null | undefined): TicketEmailSettings {
  const parsed = TicketEmailInput.safeParse(moduleSettings?.[TICKET_EMAIL_KEY] ?? {});
  return parsed.success ? parsed.data : EMPTY;
}
