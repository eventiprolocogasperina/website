// Resa dei modelli email (prompt 18). Funzioni pure: il testo scritto in admin è sempre escapato,
// le variabili pure, e l'unico markup ammesso è **grassetto**, paragrafi e a capo.
import { brandShell, buttonsHtml, P_STYLE } from '@/server/email/brand';
import type { EventLook } from '@/server/email/event-look';
import { TEMPLATE_DEFAULTS, VARIABLES, type TemplateKey, type TemplateVars } from './defaults';

const VAR = /\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/g;

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Variabili usate nel testo che il sito non conosce: l'editor le rifiuta. */
export function unknownVariables(text: string): string[] {
  return [...new Set([...text.matchAll(VAR)].map((m) => m[1]).filter((k) => !(k in VARIABLES)))];
}

/** Toglie lo spazio lasciato da una variabile vuota: "Ciao , grazie" → "Ciao, grazie". */
const tidy = (s: string) => s.replace(/[ \t]+([,.;:!?])/g, '$1').replace(/[ \t]{2,}/g, ' ');

/** Testo semplice (oggetto e versione testuale): variabili sostituite, ** tolti. */
export function renderText(text: string, vars: TemplateVars): string {
  return tidy(text.replace(VAR, (_m, k: string) => vars[k as keyof TemplateVars] ?? '').replace(/\*\*(.+?)\*\*/g, '$1'));
}

/** Corpo in HTML: paragrafi <p>, a capo <br>, **grassetto**; testo e variabili escapati. */
export function renderBodyHtml(body: string, vars: TemplateVars, paragraphStyle = ''): string {
  const style = paragraphStyle ? ` style="${paragraphStyle}"` : '';
  return body
    .trim()
    .split(/\n\s*\n/)
    .map((p) => {
      const html = tidy(escapeHtml(p).replace(VAR, (_m, k: string) => escapeHtml(vars[k as keyof TemplateVars] ?? '')))
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\n/g, '<br>');
      return `<p${style}>${html}</p>`;
    })
    .join('\n');
}

export const PARAGRAPH_STYLE = 'font-size:15px;line-height:1.5;margin:0 0 12px';

/** Valori d'esempio, per l'anteprima senza un ordine. */
export const exampleVars = (): TemplateVars => Object.fromEntries(Object.entries(VARIABLES).map(([k, v]) => [k, v.example])) as TemplateVars;

/** Email completa (layout semplice dell'associazione) per i modelli diversi dalla conferma. */
/** Con `look` (email di un'edizione) prende la testata e i colori dell'evento. */
export function renderLayoutEmail(key: TemplateKey, t: { subject: string; body: string }, vars: TemplateVars, look?: EventLook | null): { subject: string; html: string; text: string } {
  const accent = look?.accent ?? '#283983';
  const subject = renderText(t.subject, vars);
  const def = TEMPLATE_DEFAULTS[key];
  const buttons = [def.button && { ...def.button, primary: true }, def.button2 && { ...def.button2, primary: false }]
    .filter((b): b is NonNullable<typeof b> => !!b)
    .map((b) => ({ label: b.label, url: vars[b.href], primary: b.primary }))
    .filter((b): b is { label: string; url: string; primary: boolean } => !!b.url);
  const html = brandShell({
    title: subject,
    accent,
    look,
    preheader: renderText(t.body, vars).slice(0, 120),
    content: `${renderBodyHtml(t.body, vars, P_STYLE)}\n${buttonsHtml(buttons, accent)}`,
  });
  const text = `${subject}\n\n${renderText(t.body, vars)}\n${buttons.map((b) => `\n${b.label}: ${b.url}\n`).join('')}`;
  return { subject, html, text };
}
