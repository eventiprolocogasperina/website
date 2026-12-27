import 'server-only';
import { and, count, eq, inArray, isNotNull, max } from 'drizzle-orm';
import { z } from 'zod';
import type { Ctx } from '@/server/auth/context-shared';
import { getDb, withTransaction } from '@/server/db/client';
import { editions, emailLog, series } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';
import type { TemplateVars } from '@/server/domain/email-templates/defaults';
import { renderTemplateEmail, resolveTemplate } from '@/server/domain/email-templates';
import { sendLoggedEmail } from '@/server/domain/email-templates/log';
import { exampleVars } from '@/server/domain/email-templates/render';
import { siteUrl } from '@/server/email/send';
import { moduleSettings } from '../registry';
import { broadcastAudience, type AudienceRow } from './server';

// Email di ringraziamento dopo l'evento (modulo broadcast): foto e richiesta di recensione, con il
// modello "Ringraziamento" di Sistema → Notifiche. Non parte mai da sola: solo dal pulsante della
// pagina Messaggi, a lotti, e ogni ordine la riceve una volta sola (lo dice il registro degli invii).

const KEY = 'thank_you';
/** Email per lotto: restano lontane dal limite di Resend (2 al secondo) e dal tempo massimo di Vercel. */
export const THANK_YOU_BATCH = 20;
const PAUSE_MS = 550;
/**
 * Sul Preview di Vercel (che legge il database vero) le email vanno solo all'indirizzo di prova o non
 * partono: se ne mandano al massimo 3, segnate come prove, così gli ordini veri non risultano "già ringraziati".
 */
const isRehearsal = () => process.env.VERCEL_ENV === 'preview' || !!process.env.EMAIL_REDIRECT_TO?.trim();
const REHEARSAL_MAX = 3;

/** Stati in cui l'evento c'è già stato. Prima no; da archiviata l'edizione è in sola lettura. */
const READY = ['live', 'concluded'] as const;

export const ThankYouInput = z.object({
  editionId: z.string().uuid(),
  /** 'in': solo chi è entrato (consigliato); 'any': tutti gli ordini pagati. */
  checkedIn: z.enum(['any', 'in']).default('in'),
  /** Pagina con le foto e il pulsante della recensione (blocco Ricordi): di norma la pagina del format. */
  pageUrl: z
    .string()
    .trim()
    .url('Scrivi un indirizzo completo, che inizia con https://')
    .refine((u) => u.startsWith('https://') || u.startsWith('http://localhost'), 'Il link deve iniziare con https://'),
});
export const ThankYouSendInput = ThankYouInput.extend({
  /** Destinatari visti nell'anteprima: solo per il primo lotto, se sono cambiati si rifà l'anteprima. */
  expectedRecipients: z.number().int().min(0).optional(),
});

const linksFor = (pageUrl: string): TemplateVars => {
  const base = pageUrl.replace(/#.*$/, '');
  return { 'galleria.link': `${base}#ricordi`, 'recensione.link': `${base}#recensione` };
};

/** Pagina proposta: quella pubblica del format (dove sta il blocco Ricordi), altrimenti la scheda dell'edizione. */
export async function defaultThankYouPage(edition: { slug: string; seriesId: string | null }): Promise<string> {
  const [s] = edition.seriesId ? await getDb().select({ landingPath: series.landingPath, slug: series.slug }).from(series).where(eq(series.id, edition.seriesId)) : [];
  const path = s?.landingPath || (s ? `/${s.slug}` : `/eventi/${edition.slug}`);
  return `${siteUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Una email per indirizzo; fuori chi l'ha già ricevuta da un qualsiasi suo ordine dell'edizione. */
async function plan(ctx: Ctx, input: z.input<typeof ThankYouInput>) {
  const data = ThankYouInput.parse(input);
  const [edition] = await getDb().select().from(editions).where(eq(editions.id, data.editionId));
  if (!edition) throw new DomainError('NOT_FOUND');
  if (!moduleSettings('broadcast', edition.moduleSettings).email) throw new DomainError('VALIDATION', { message: 'L’invio per email è spento nelle impostazioni del modulo Messaggi.' });
  const rows = await broadcastAudience(ctx, { editionId: edition.id, checkedIn: data.checkedIn }); // permesso orders.edit e modulo attivo

  const logged = rows.length
    ? await getDb()
        .select({ orderId: emailLog.orderId, status: emailLog.status })
        .from(emailLog)
        .where(and(eq(emailLog.templateKey, KEY), eq(emailLog.editionId, edition.id), eq(emailLog.isTest, false), isNotNull(emailLog.orderId), inArray(emailLog.orderId, rows.map((r) => r.orderId))))
    : [];
  const done = new Set(logged.filter((l) => l.status !== 'failed').map((l) => l.orderId));
  const failedBefore = new Set(logged.filter((l) => l.status === 'failed').map((l) => l.orderId));

  const byEmail = new Map<string, AudienceRow[]>();
  for (const r of rows) {
    const k = r.email.trim().toLowerCase();
    if (!k) continue;
    byEmail.set(k, [...(byEmail.get(k) ?? []), r]);
  }
  const todo: AudienceRow[] = [];
  let already = 0;
  for (const group of byEmail.values()) {
    if (group.some((r) => done.has(r.orderId))) already++;
    else todo.push(group[0]);
  }
  // Chi non è riuscito in un lotto precedente va in fondo: un indirizzo sbagliato non blocca gli altri.
  todo.sort((a, b) => Number(failedBefore.has(a.orderId)) - Number(failedBefore.has(b.orderId)));
  return { data, edition, todo, already };
}

export type ThankYouPreview = { recipients: number; alreadySent: number; subject: string; html: string; customized: boolean; ready: boolean; status: string };

/** Anteprima: a quante persone partirebbe, a quante è già arrivata, e l'email con dati d'esempio. */
export async function previewThankYou(ctx: Ctx, input: z.input<typeof ThankYouInput>): Promise<ThankYouPreview> {
  const { data, edition, todo, already } = await plan(ctx, input);
  const t = await resolveTemplate(KEY, edition.id);
  const email = await renderTemplateEmail(KEY, edition.id, { ...exampleVars(), 'edizione.titolo': edition.title, 'edizione.luogo': edition.location ?? '', ...linksFor(data.pageUrl) });
  return { recipients: todo.length, alreadySent: already, subject: email.subject, html: email.html, customized: t.source !== 'default', ready: (READY as readonly string[]).includes(edition.status), status: edition.status };
}

function varsFor(r: AudienceRow, edition: { title: string; location: string | null }, pageUrl: string): TemplateVars {
  return { 'cliente.nome': r.name?.split(' ')[0] ?? '', 'ordine.codice': r.orderCode, 'edizione.titolo': edition.title, 'edizione.luogo': edition.location ?? '', ...linksFor(pageUrl) };
}

/** Prova: la stessa email, con i dati d'esempio, solo all'indirizzo di chi la chiede. */
export async function sendThankYouTest(ctx: Ctx, input: z.input<typeof ThankYouInput>): Promise<{ to: string }> {
  const { data, edition } = await plan(ctx, input);
  const to = ctx.user?.email;
  if (!to) throw new DomainError('VALIDATION', { message: 'Il tuo utente non ha un indirizzo email: aggiungilo nel profilo.' });
  const email = await renderTemplateEmail(KEY, edition.id, { ...exampleVars(), 'edizione.titolo': edition.title, 'edizione.luogo': edition.location ?? '', ...linksFor(data.pageUrl) });
  const ok = await sendLoggedEmail({ to, subject: `[Prova] ${email.subject}`, html: email.html, text: email.text }, { templateKey: KEY, editionId: edition.id, isTest: true });
  if (!ok) throw new DomainError('VALIDATION', { message: 'Email di prova non inviata. Controlla il registro degli invii in Sistema → Notifiche.' });
  return { to };
}

export type ThankYouBatchResult = { sent: number; failed: number; remaining: number; rehearsal?: boolean };

/**
 * Invia un lotto di ringraziamenti e dice quanti ne restano: la pagina richiama finché non sono finiti.
 * Si può interrompere e riprendere: chi l'ha già ricevuta non la riceve di nuovo.
 */
export async function sendThankYouBatch(ctx: Ctx, input: z.input<typeof ThankYouSendInput>): Promise<ThankYouBatchResult> {
  const send = ThankYouSendInput.parse(input);
  const { data, edition, todo } = await plan(ctx, send);
  if (edition.status === 'archived') throw new DomainError('EDITION_ARCHIVED');
  if (!(READY as readonly string[]).includes(edition.status)) throw new DomainError('VALIDATION', { message: 'Il ringraziamento si invia quando l’evento è in corso o concluso.' });
  if (send.expectedRecipients !== undefined && send.expectedRecipients !== todo.length)
    throw new DomainError('CONFLICT', { message: `I destinatari sono cambiati (ora ${todo.length}). Ricalcola l’anteprima e conferma di nuovo.` });

  const rehearsal = isRehearsal();
  const batch = todo.slice(0, rehearsal ? REHEARSAL_MAX : THANK_YOU_BATCH);
  const t = await resolveTemplate(KEY, edition.id);
  let sent = 0;
  for (const [i, r] of batch.entries()) {
    if (i > 0) await new Promise((res) => setTimeout(res, PAUSE_MS));
    const email = await renderTemplateEmail(KEY, edition.id, varsFor(r, edition, data.pageUrl), t);
    if (await sendLoggedEmail({ to: r.email, subject: email.subject, html: email.html, text: email.text }, { templateKey: KEY, editionId: edition.id, orderId: r.orderId, isTest: rehearsal })) sent++;
  }
  if (batch.length)
    await withTransaction((tx) =>
      audit(tx, ctx, 'broadcast.thank_you_sent', { entityType: 'edition', entityId: edition.id, edition: edition.slug, after: { sent, failed: batch.length - sent, checkedIn: data.checkedIn, rehearsal } }),
    );
  if (rehearsal) return { sent, failed: batch.length - sent, remaining: 0, rehearsal };
  return { sent, failed: batch.length - sent, remaining: todo.length - sent };
}

export type ThankYouSummary = { sent: number; failed: number; lastAt: string | null };

/** Quanti ringraziamenti sono partiti per l'edizione (dal registro degli invii, senza le prove). */
export async function thankYouSummary(editionId: string): Promise<ThankYouSummary> {
  const rows = await getDb()
    .select({ status: emailLog.status, n: count(), last: max(emailLog.createdAt) })
    .from(emailLog)
    .where(and(eq(emailLog.templateKey, KEY), eq(emailLog.editionId, editionId), eq(emailLog.isTest, false)))
    .groupBy(emailLog.status);
  const last = rows.map((r) => r.last).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
  return { sent: rows.filter((r) => r.status !== 'failed').reduce((a, r) => a + r.n, 0), failed: rows.find((r) => r.status === 'failed')?.n ?? 0, lastAt: last?.toISOString() ?? null };
}
