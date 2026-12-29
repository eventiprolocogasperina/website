import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { formatDateTime } from '@/lib/dates';
import { BODY_LABELS, convocationDeadline, STATUTE_DIGEST } from '@/lib/riunioni/statuto';
import type { Ctx } from '@/server/auth/context-shared';
import { getDb } from '@/server/db/client';
import { meetings, userAiKeys, type AgendaItem } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';
import { decryptSecret, encryptSecret } from '@/server/domain/refunds/crypto';
import { log } from '@/server/log';
import { assertManage, getMeeting, getRiunioniSettings, meetingContext, recentAgendas } from './index';

/*
 * Claude per le riunioni, con la chiave API personale dell'utente (tabella user_ai_keys, cifrata).
 * Cosa parte verso Anthropic:
 * - ordine del giorno: organo, data, cose da discutere scritte da chi usa l'admin, punti calcolati
 *   dallo statuto, titoli delle ultime riunioni, il riassunto dello statuto, numero di domande in
 *   attesa e di soci con diritto di voto. Nessun nome.
 * - verbale: in più il modello di verbale, i presenti (nomi scritti da chi verbalizza) e gli appunti.
 * Le scadenze non le decide mai Claude: vengono da src/lib/riunioni/statuto.ts.
 */

export const AI_MODEL = 'claude-opus-5-6';

export type AiKeyStatus = { configured: boolean; hint: string | null; lastUsedAt: string | null; encryptionReady: boolean };

const encryptionReady = () => Buffer.from(process.env.REFUND_ENCRYPTION_KEY ?? '', 'base64').length === 32;

export async function getOwnAiKeyStatus(ctx: Ctx): Promise<AiKeyStatus> {
  if (!ctx.user) return { configured: false, hint: null, lastUsedAt: null, encryptionReady: encryptionReady() };
  const [row] = await getDb().select({ hint: userAiKeys.keyHint, lastUsedAt: userAiKeys.lastUsedAt }).from(userAiKeys).where(eq(userAiKeys.userId, ctx.user.id));
  return { configured: !!row, hint: row?.hint ?? null, lastUsedAt: row?.lastUsedAt?.toISOString() ?? null, encryptionReady: encryptionReady() };
}

/** Salva la chiave dopo averla provata con una chiamata gratuita (elenco dei modelli). */
export async function setOwnAiKey(ctx: Ctx, rawKey: string): Promise<{ hint: string }> {
  if (!ctx.user || ctx.legacy) throw new DomainError('FORBIDDEN', { message: 'La chiave si collega a un utente con email.' });
  const key = z
    .string()
    .trim()
    .regex(/^sk-ant-[A-Za-z0-9_-]{20,}$/, 'Non sembra una chiave API di Claude (inizia con sk-ant-).')
    .parse(rawKey);
  if (key.startsWith('sk-ant-admin')) throw new DomainError('VALIDATION', { message: 'Questa è una chiave di amministrazione: crea una chiave API normale.' });
  try {
    await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 15_000 }).models.retrieve(AI_MODEL);
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new DomainError('VALIDATION', { message: 'Anthropic non accetta questa chiave. Controlla di averla copiata tutta.' });
    if (error instanceof Anthropic.APIError) throw new DomainError('VALIDATION', { message: `Anthropic ha risposto con un errore (${error.status ?? 'rete'}). Riprova tra poco.` });
    throw error;
  }
  const hint = `sk-ant-…${key.slice(-4)}`;
  const db = getDb();
  await db
    .insert(userAiKeys)
    .values({ userId: ctx.user.id, keyEncrypted: encryptSecret(key), keyHint: hint })
    .onConflictDoUpdate({ target: userAiKeys.userId, set: { keyEncrypted: encryptSecret(key), keyHint: hint, updatedAt: new Date() } });
  // Mai la chiave nel registro (§18.8): solo l'ultimo pezzo.
  await audit(db, ctx, 'ai_key.saved', { entityType: 'user', entityId: ctx.user.id, after: { hint } });
  return { hint };
}

export async function deleteOwnAiKey(ctx: Ctx): Promise<void> {
  if (!ctx.user) throw new DomainError('FORBIDDEN');
  const db = getDb();
  await db.delete(userAiKeys).where(eq(userAiKeys.userId, ctx.user.id));
  await audit(db, ctx, 'ai_key.deleted', { entityType: 'user', entityId: ctx.user.id });
}

async function clientFor(ctx: Ctx): Promise<Anthropic> {
  if (!ctx.user) throw new DomainError('FORBIDDEN');
  const [row] = await getDb().select({ enc: userAiKeys.keyEncrypted }).from(userAiKeys).where(eq(userAiKeys.userId, ctx.user.id));
  if (!row) throw new DomainError('VALIDATION', { message: 'Prima aggiungi la tua chiave API di Claude dal Profilo.' });
  await getDb().update(userAiKeys).set({ lastUsedAt: new Date() }).where(eq(userAiKeys.userId, ctx.user.id));
  return new Anthropic({ apiKey: decryptSecret(row.enc), maxRetries: 1, timeout: 120_000 });
}

function apiError(error: unknown): never {
  if (error instanceof DomainError) throw error;
  if (error instanceof Anthropic.AuthenticationError) throw new DomainError('VALIDATION', { message: 'La tua chiave non è più valida: aggiornala dal Profilo.' });
  if (error instanceof Anthropic.RateLimitError) throw new DomainError('RATE_LIMITED', { message: 'Anthropic chiede di aspettare un momento (limite di richieste). Riprova tra un minuto.' });
  if (error instanceof Anthropic.BadRequestError && /credit|balance/i.test(error.message)) throw new DomainError('VALIDATION', { message: 'Il credito del tuo account Anthropic è finito: ricaricalo dalla Console.' });
  if (error instanceof Anthropic.APIError) {
    log.error('Claude non ha risposto per le riunioni', { status: error.status });
    throw new DomainError('INTERNAL', { message: 'Claude non ha risposto. Riprova tra poco.' });
  }
  throw error;
}

const SYSTEM = `Lavori per la segreteria della Pro Loco di Gasperina APS (associazione di promozione sociale, rete UNPLI). Scrivi in italiano, con il registro di un verbale o di un avviso associativo: chiaro, sobrio, senza enfasi. Non inventare mai fatti, numeri, nomi, delibere o votazioni che non ti sono stati dati: dove manca un dato lascia il segnaposto tra parentesi quadre. Non indicare tu scadenze o termini: quelli li calcola il gestionale dallo statuto.

${STATUTE_DIGEST}`;

const SuggestionSchema = z.object({
  items: z.array(z.object({ title: z.string(), why: z.string(), article: z.string() })),
  remarks: z.string(),
});
export type AgendaSuggestion = { items: Array<AgendaItem & { why: string }>; remarks: string };

/** Ordine del giorno suggerito da Claude, a partire dai punti calcolati dallo statuto. */
export async function suggestAgenda(ctx: Ctx, id: string): Promise<AgendaSuggestion> {
  assertManage(ctx);
  const m = await getMeeting(ctx, id);
  const c = await meetingContext(ctx, m);
  const history = await recentAgendas(m.body, m.startsAt);
  const deadline = convocationDeadline(m.body, m.startsAt, { urgent: m.urgent });
  const prompt = [
    `Riunione da preparare: ${BODY_LABELS[m.body]}${m.urgent ? ' (convocazione d’urgenza)' : ''}, ${formatDateTime(m.startsAt)}. Titolo: ${m.title}.`,
    `Avviso da inviare entro il ${deadline.sendBy} (${deadline.article}): già calcolato, non ripeterlo.`,
    m.body === 'assembly' ? `Soci con diritto di voto alla data: ${c.voters} su ${c.admitted} ammessi.` : `Domande di ammissione in attesa: ${c.pendingApplications}.`,
    `Punti già individuati dallo statuto:\n${c.ruleItems.map((i) => `- ${i.title}${i.article ? ` (${i.article})` : ''}`).join('\n')}`,
    `Ordine del giorno già scritto:\n${m.agenda.length ? m.agenda.map((i) => `- ${i.title}`).join('\n') : '(vuoto)'}`,
    `Cose da discutere segnate dalla segreteria:\n${m.topics || '(nessuna)'}`,
    history.length ? `Ultime riunioni dello stesso organo:\n${history.map((h) => `- ${formatDateTime(h.startsAt)} ${h.title}: ${h.agenda.map((a) => a.title).join('; ')}`).join('\n')}` : '',
    'Proponi l’ordine del giorno completo, nell’ordine in cui trattarlo: formula ogni punto come titolo da avviso ("Approvazione del…", "Deliberazione su…"), metti "Varie ed eventuali" per ultimo. Per ogni punto: perché serve, in una riga, e l’articolo dello statuto che lo fonda se c’è (altrimenti stringa vuota). Controlla che ogni punto sia di competenza di questo organo secondo lo statuto; se una cosa da discutere spetta all’altro organo, dillo in remarks. In remarks metti anche cosa manca o va verificato (massimo 4 frasi).',
  ]
    .filter(Boolean)
    .join('\n\n');
  const client = await clientFor(ctx);
  try {
    const res = await client.beta.messages.parse({
      model: AI_MODEL,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(SuggestionSchema) },
      system: SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    });
    if (res.stop_reason !== 'end_turn' || !res.parsed_output) throw new DomainError('INTERNAL', { message: 'Claude non ha dato una proposta utilizzabile. Riprova.' });
    await audit(getDb(), ctx, 'meetings.ai_agenda', { entityType: 'meeting', entityId: m.id, after: { model: res.model, input: res.usage.input_tokens, output: res.usage.output_tokens } });
    return {
      items: res.parsed_output.items.map((i) => ({ title: i.title, why: i.why, article: i.article || null, source: 'claude' as const })),
      remarks: res.parsed_output.remarks,
    };
  } catch (error) {
    apiError(error);
  }
}

/** Bozza del verbale secondo il modello salvato: la rilegge e la corregge chi verbalizza. */
export async function draftMinutes(ctx: Ctx, id: string): Promise<{ minutes: string }> {
  assertManage(ctx);
  const m = await getMeeting(ctx, id);
  if (m.minutesApprovedAt) throw new DomainError('CONFLICT', { message: 'Il verbale è già approvato.' });
  if (!m.notes?.trim() && !m.attendees?.trim()) throw new DomainError('VALIDATION', { message: 'Scrivi prima presenti e appunti della riunione: Claude parte da quelli.' });
  const settings = await getRiunioniSettings(ctx);
  const c = await meetingContext(ctx, m);
  const prompt = [
    `Scrivi il verbale di questa riunione seguendo il MODELLO qui sotto, parola per parola dove il modello è fisso.`,
    `Organo: ${BODY_LABELS[m.body]}. Data e ora: ${formatDateTime(m.startsAt)}${m.secondCallAt ? ` (seconda convocazione: ${formatDateTime(m.secondCallAt)})` : ''}. Luogo: ${m.location || '[luogo]'}. ${m.convenedAt ? `Avviso inviato il ${formatDateTime(m.convenedAt)}.` : 'Data dell’avviso: [da indicare].'}`,
    m.body === 'assembly' ? `Soci con diritto di voto: ${c.voters}. Quorum prima convocazione: ${c.quorum?.firstCall} (art. 7.9); in seconda qualunque numero.` : 'Consiglieri: 8; quorum: 5 presenti (art. 8.14). In parità prevale il voto del Presidente.',
    `ORDINE DEL GIORNO:\n${m.agenda.map((a, i) => `${i + 1}. ${a.title}`).join('\n') || '[non indicato]'}`,
    `PRESENTI E DELEGHE (scritti da chi verbalizza):\n${m.attendees || '[non indicati]'}`,
    `APPUNTI DELLA RIUNIONE:\n${m.notes || '[nessuno]'}`,
    `MODELLO:\n${settings.template}`,
    'Regole: usa solo i fatti degli appunti; se un voto, un numero o un nome non c’è, lascia il segnaposto tra parentesi quadre. Tratta i punti nell’ordine dell’ordine del giorno; per le "varie ed eventuali" niente delibere. Se gli appunti fanno pensare a una delibera su un punto non scritto nell’ordine del giorno, non verbalizzarla come delibera e segnalalo in fondo, dopo una riga "NOTE PER LA SEGRETERIA:". Restituisci solo il testo del verbale (ed eventuali note), senza commenti né markdown.',
  ].join('\n\n');
  const client = await clientFor(ctx);
  try {
    const res = await client.beta.messages
      .stream({
        model: AI_MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        system: SYSTEM,
        messages: [{ role: 'user', content: prompt }],
      })
      .finalMessage();
    if (res.stop_reason === 'refusal') throw new DomainError('INTERNAL', { message: 'Claude non ha scritto il verbale. Riprova o scrivilo a mano.' });
    const text = res.content
      .filter((b) => b.type === 'text')
      .map((b) => (b as { text: string }).text)
      .join('')
      .trim();
    if (!text) throw new DomainError('INTERNAL', { message: 'Claude non ha restituito testo. Riprova.' });
    await getDb().update(meetings).set({ minutes: text, updatedAt: new Date() }).where(eq(meetings.id, m.id));
    await audit(getDb(), ctx, 'meetings.ai_minutes', { entityType: 'meeting', entityId: m.id, after: { model: res.model, input: res.usage.input_tokens, output: res.usage.output_tokens, truncated: res.stop_reason === 'max_tokens' } });
    return { minutes: text };
  } catch (error) {
    apiError(error);
  }
}
