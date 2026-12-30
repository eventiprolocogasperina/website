import 'server-only';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SafeResend as Resend } from '@/server/email/resend';
import { log } from '@/server/log';

import { boxHtml, brandShell, buttonsHtml, esc, FROM_ADDRESS, fromFor, P_STYLE, type Sender } from '@/server/email/brand';

export { FROM_ADDRESS };

/** Indirizzo pubblico del sito per i link nelle email. Mai dall'header Host, che si può falsificare. */
export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_BASE_URL || 'https://prolocogasperina.it').replace(/\/$/, '');
}

export type Email = { to: string; subject: string; html: string; text: string; from?: string; attachments?: Array<{ filename: string; content: Buffer; contentType?: string; contentId?: string }> };

export type Delivery = { status: 'sent' | 'outbox' | 'failed'; providerId?: string; error?: string };

/**
 * Invia un'email con Resend e restituisce l'esito con l'ID del messaggio (per il registro degli invii).
 * In sviluppo, con EMAIL_DEV_OUTBOX=1, la scrive invece in dev/outbox/ (cartella non versionata)
 * per poter aprire i link senza un servizio di posta.
 */
export async function deliverEmail(email: Email): Promise<Delivery> {
  if (process.env.EMAIL_DEV_OUTBOX === '1' && process.env.NODE_ENV !== 'production') {
    const dir = path.join(process.cwd(), 'dev', 'outbox');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.html`);
    let html = email.html;
    for (const a of email.attachments ?? []) {
      const name = file.replace(/\.html$/, `-${a.filename}`);
      await writeFile(name, a.content);
      // Le immagini in linea (cid:) puntano al file accanto, per vederle aprendo l'HTML.
      if (a.contentId) html = html.replaceAll(`cid:${a.contentId}`, path.basename(name));
    }
    await writeFile(file, `<!-- A: ${email.to} | Oggetto: ${email.subject} -->\n${html}`);
    log.info('Email scritta nella cartella dev/outbox', { file: path.basename(file) });
    return { status: 'outbox', providerId: path.basename(file) };
  }
  if (!process.env.RESEND_API_KEY) {
    log.error('RESEND_API_KEY mancante: email non inviata', { subject: email.subject });
    return { status: 'failed', error: 'RESEND_API_KEY mancante' };
  }
  const { data, error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ ...email, from: email.from ?? FROM_ADDRESS });
  if (error) {
    log.error('Invio email non riuscito', { subject: email.subject, error: error.message });
    return { status: 'failed', error: error.message.slice(0, 300) };
  }
  return { status: 'sent', providerId: data?.id };
}

/** Come deliverEmail, solo vero o falso: per gli invii che non vanno nel registro (password, inviti). */
export async function sendEmail(email: Email): Promise<boolean> {
  return (await deliverEmail(email)).status !== 'failed';
}

/**
 * Email semplice con la veste dell'associazione: inviti, password, avvisi, area soci.
 * `highlight` mette un codice grande in un riquadro, `details` righe etichetta/valore.
 */
export function actionEmail({ to, subject, intro, button, url, outro, highlight, details, sender }: { to: string; subject: string; intro: string; button?: string; url?: string; outro: string; highlight?: { label: string; value: string }; details?: Array<[string, string]>; sender?: Sender }): Email {
  const content = [
    ...intro.split(/\n\s*\n/).map((p) => `<p style="${P_STYLE}">${esc(p).replace(/\n/g, '<br>')}</p>`),
    highlight || details?.length ? boxHtml({ label: highlight?.label, big: highlight?.value, rows: details }) : '',
    button && url ? buttonsHtml([{ label: button, url }]) : '',
  ].join('\n');
  const html = brandShell({ title: subject, content, preheader: intro.slice(0, 120), note: outro, sender });
  const extra = [highlight ? `${highlight.label}: ${highlight.value}` : '', ...(details ?? []).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join('\n');
  const text = `${subject}\n\n${intro}\n\n${extra ? `${extra}\n\n` : ''}${button && url ? `${button}: ${url}\n\n` : ''}${outro}\n`;
  return { to, subject, html, text, ...(sender ? { from: fromFor(sender) } : {}) };
}
