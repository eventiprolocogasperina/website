import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { ApiError as GeminiApiError, GoogleGenAI } from '@google/genai';
import { and, eq } from 'drizzle-orm';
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
import { plainMinutes } from './plain';

/*
 * Bozze per le riunioni con l'intelligenza artificiale, con la chiave API personale dell'utente
 * (tabella user_ai_keys, cifrata): Claude (Anthropic) o Gemini (Google), a scelta di chi la usa.
 * Senza chiave resta la bozza semplice compilata dal sito (./plain.ts).
 * Cosa parte verso il fornitore:
 * - ordine del giorno: organo, data, cose da discutere scritte da chi usa l'admin, punti calcolati
 *   dallo statuto, titoli delle ultime riunioni, il riassunto dello statuto, numero di domande in
 *   attesa e di soci con diritto di voto. Nessun nome.
 * - verbale: in più il modello di verbale, i presenti (nomi scritti da chi verbalizza) e gli appunti.
 * Le scadenze non le decide mai il modello: vengono da src/lib/riunioni/statuto.ts.
 */

export type AiProvider = 'claude' | 'gemini';
export const PROVIDERS: Record<AiProvider, { label: string; model: string; console: string }> = {
  claude: { label: 'Claude', model: 'claude-opus-5-6', console: 'platform.claude.com' },
  gemini: { label: 'Gemini', model: 'gemini-3.8-flash', console: 'aistudio.google.com' },
};
const Provider = z.enum(['claude', 'gemini']);

export type AiKeyStatus = { encryptionReady: boolean; keys: Record<AiProvider, { configured: boolean; hint: string | null; lastUsedAt: string | null }> };

const encryptionReady = () => Buffer.from(process.env.REFUND_ENCRYPTION_KEY ?? '', 'base64').length === 32;

export async function getOwnAiKeyStatus(ctx: Ctx): Promise<AiKeyStatus> {
  const empty = { configured: false, hint: null, lastUsedAt: null };
  const keys: AiKeyStatus['keys'] = { claude: { ...empty }, gemini: { ...empty } };
  if (ctx.user) {
    const rows = await getDb().select({ provider: userAiKeys.provider, hint: userAiKeys.keyHint, lastUsedAt: userAiKeys.lastUsedAt }).from(userAiKeys).where(eq(userAiKeys.userId, ctx.user.id));
    for (const r of rows) if (r.provider in keys) keys[r.provider as AiProvider] = { configured: true, hint: r.hint, lastUsedAt: r.lastUsedAt?.toISOString() ?? null };
  }
  return { encryptionReady: encryptionReady(), keys };
}

const KEY_FORMAT: Record<AiProvider, { re: RegExp; message: string }> = {
  claude: { re: /^sk-ant-[A-Za-z0-9_-]{20,}$/, message: 'Non sembra una chiave API di Claude (inizia con sk-ant-).' },
  gemini: { re: /^[A-Za-z0-9._-]{30,}$/, message: 'Non sembra una chiave API di Gemini (la copi da Google AI Studio).' },
};

/** Prova la chiave con una chiamata gratuita (dati del modello). */
async function checkKey(provider: AiProvider, key: string): Promise<void> {
  try {
    if (provider === 'claude') await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 15_000 }).models.retrieve(PROVIDERS.claude.model);
    else await new GoogleGenAI({ apiKey: key, httpOptions: { timeout: 15_000 } }).models.get({ model: PROVIDERS.gemini.model });
  } catch (error) {
    const status = error instanceof Anthropic.APIError ? error.status : error instanceof GeminiApiError ? error.status : null;
    if (status === 400 || status === 401 || status === 403) throw new DomainError('VALIDATION', { message: `${PROVIDERS[provider].label} non accetta questa chiave. Controlla di averla copiata tutta.` });
    if (status) throw new DomainError('VALIDATION', { message: `${PROVIDERS[provider].label} ha risposto con un errore (${status}). Riprova tra poco.` });
    throw error;
  }
}

export async function setOwnAiKey(ctx: Ctx, providerIn: AiProvider, rawKey: string): Promise<{ hint: string }> {
  if (!ctx.user || ctx.legacy) throw new DomainError('FORBIDDEN', { message: 'La chiave si collega a un utente con email.' });
  const provider = Provider.parse(providerIn);
  const key = z.string().trim().regex(KEY_FORMAT[provider].re, KEY_FORMAT[provider].message).parse(rawKey);
  if (key.startsWith('sk-ant-admin')) throw new DomainError('VALIDATION', { message: 'Questa è una chiave di amministrazione: crea una chiave API normale.' });
  await checkKey(provider, key);
  const hint = `${provider === 'claude' ? 'sk-ant-' : ''}…${key.slice(-4)}`;
  const db = getDb();
  const enc = encryptSecret(key);
  await db
    .insert(userAiKeys)
    .values({ userId: ctx.user.id, provider, keyEncrypted: enc, keyHint: hint })
    .onConflictDoUpdate({ target: [userAiKeys.userId, userAiKeys.provider], set: { keyEncrypted: enc, keyHint: hint, updatedAt: new Date() } });
  // Mai la chiave nel registro (§18.8): solo l'ultimo pezzo.
  await audit(db, ctx, 'ai_key.saved', { entityType: 'user', entityId: ctx.user.id, after: { provider, hint } });
  return { hint };
}

export async function deleteOwnAiKey(ctx: Ctx, providerIn: AiProvider): Promise<void> {
  if (!ctx.user) throw new DomainError('FORBIDDEN');
  const provider = Provider.parse(providerIn);
  const db = getDb();
  await db.delete(userAiKeys).where(and(eq(userAiKeys.userId, ctx.user.id), eq(userAiKeys.provider, provider)));
  await audit(db, ctx, 'ai_key.deleted', { entityType: 'user', entityId: ctx.user.id, after: { provider } });
}

async function keyFor(ctx: Ctx, provider: AiProvider): Promise<string> {
  if (!ctx.user) throw new DomainError('FORBIDDEN');
  const where = and(eq(userAiKeys.userId, ctx.user.id), eq(userAiKeys.provider, provider));
  const [row] = await getDb().select({ enc: userAiKeys.keyEncrypted }).from(userAiKeys).where(where);
  if (!row) throw new DomainError('VALIDATION', { message: `Prima aggiungi la tua chiave di ${PROVIDERS[provider].label} dal Profilo.` });
  await getDb().update(userAiKeys).set({ lastUsedAt: new Date() }).where(where);
  return decryptSecret(row.enc);
}

function apiError(provider: AiProvider, error: unknown): never {
  if (error instanceof DomainError) throw error;
  const name = PROVIDERS[provider].label;
  const status = error instanceof Anthropic.APIError ? error.status : error instanceof GeminiApiError ? error.status : null;
  const message = error instanceof Error ? error.message : '';
  if (status === 401 || status === 403) throw new DomainError('VALIDATION', { message: `La tua chiave di ${name} non è più valida: aggiornala dal Profilo.` });
  if (status === 429) throw new DomainError('RATE_LIMITED', { message: `${name} chiede di aspettare (limite di richieste, o quota gratuita finita). Riprova tra un minuto.` });
  if (status === 400 && /credit|balance|billing/i.test(message)) throw new DomainError('VALIDATION', { message: `Il credito del tuo account ${name} è finito.` });
  if (status) {
    log.error('Bozza AI per le riunioni non riuscita', { provider, status });
    throw new DomainError('INTERNAL', { message: `${name} non ha risposto. Riprova tra poco o usa la bozza semplice.` });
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

/** Ordine del giorno suggerito dal modello scelto, a partire dai punti calcolati dallo statuto. */
export async function suggestAgenda(ctx: Ctx, id: string, providerIn: AiProvider = 'claude'): Promise<AgendaSuggestion> {
  assertManage(ctx);
  const provider = Provider.parse(providerIn);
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
  const key = await keyFor(ctx, provider);
  try {
    const out = provider === 'claude' ? await claudeJson(key, prompt) : await geminiJson(key, prompt);
    await audit(getDb(), ctx, 'meetings.ai_agenda', { entityType: 'meeting', entityId: m.id, after: { provider, model: out.model, input: out.input, output: out.output } });
    return {
      items: out.data.items.map((i) => ({ title: i.title, why: i.why, article: i.article || null, source: provider })),
      remarks: out.data.remarks,
    };
  } catch (error) {
    apiError(provider, error);
  }
}

type Usage = { model: string; input: number | null; output: number | null };

async function claudeJson(key: string, prompt: string): Promise<Usage & { data: z.infer<typeof SuggestionSchema> }> {
  const res = await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 120_000 }).beta.messages.parse({
    model: PROVIDERS.claude.model,
    max_tokens: 8000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: betaZodOutputFormat(SuggestionSchema) },
    system: SYSTEM,
    messages: [{ role: 'user', content: prompt }],
  });
  if (res.stop_reason !== 'end_turn' || !res.parsed_output) throw new DomainError('INTERNAL', { message: 'Claude non ha dato una proposta utilizzabile. Riprova.' });
  return { data: res.parsed_output, model: res.model, input: res.usage.input_tokens, output: res.usage.output_tokens };
}

async function geminiJson(key: string, prompt: string): Promise<Usage & { data: z.infer<typeof SuggestionSchema> }> {
  const res = await new GoogleGenAI({ apiKey: key, httpOptions: { timeout: 120_000 } }).models.generateContent({
    model: PROVIDERS.gemini.model,
    contents: prompt,
    config: { systemInstruction: SYSTEM, responseMimeType: 'application/json', responseJsonSchema: z.toJSONSchema(SuggestionSchema) },
  });
  const parsed = SuggestionSchema.safeParse(safeJson(res.text));
  if (!parsed.success) throw new DomainError('INTERNAL', { message: 'Gemini non ha dato una proposta utilizzabile. Riprova.' });
  return { data: parsed.data, model: PROVIDERS.gemini.model, input: res.usageMetadata?.promptTokenCount ?? null, output: res.usageMetadata?.candidatesTokenCount ?? null };
}

function safeJson(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? '');
  } catch {
    return null;
  }
}

async function claudeText(key: string, prompt: string): Promise<Usage & { text: string; truncated: boolean }> {
  const res = await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 120_000 }).beta.messages
    .stream({
      model: PROVIDERS.claude.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    })
    .finalMessage();
  if (res.stop_reason === 'refusal') throw new DomainError('INTERNAL', { message: 'Claude non ha scritto il verbale. Riprova o usa la bozza semplice.' });
  const text = res.content
    .filter((b) => b.type === 'text')
    .map((b) => (b as { text: string }).text)
    .join('');
  return { text, truncated: res.stop_reason === 'max_tokens', model: res.model, input: res.usage.input_tokens, output: res.usage.output_tokens };
}

async function geminiText(key: string, prompt: string): Promise<Usage & { text: string; truncated: boolean }> {
  const res = await new GoogleGenAI({ apiKey: key, httpOptions: { timeout: 120_000 } }).models.generateContent({
    model: PROVIDERS.gemini.model,
    contents: prompt,
    config: { systemInstruction: SYSTEM, maxOutputTokens: 16000 },
  });
  return { text: res.text ?? '', truncated: res.candidates?.[0]?.finishReason === 'MAX_TOKENS', model: PROVIDERS.gemini.model, input: res.usageMetadata?.promptTokenCount ?? null, output: res.usageMetadata?.candidatesTokenCount ?? null };
}

/**
 * Bozza del verbale secondo il modello salvato: la rilegge e la corregge chi verbalizza. Con
 * `plain` niente intelligenza artificiale: il sito compila la bozza semplice da solo.
 */
export async function draftMinutes(ctx: Ctx, id: string, mode: AiProvider | 'plain' = 'claude'): Promise<{ minutes: string }> {
  assertManage(ctx);
  const m = await getMeeting(ctx, id);
  if (m.minutesApprovedAt) throw new DomainError('CONFLICT', { message: 'Il verbale è già approvato.' });
  const c = await meetingContext(ctx, m);
  if (mode === 'plain') {
    const text = plainMinutes(m, c);
    await getDb().update(meetings).set({ minutes: text, updatedAt: new Date() }).where(eq(meetings.id, m.id));
    await audit(getDb(), ctx, 'meetings.plain_minutes', { entityType: 'meeting', entityId: m.id });
    return { minutes: text };
  }
  const provider = Provider.parse(mode);
  if (!m.notes?.trim() && !m.attendees?.trim()) throw new DomainError('VALIDATION', { message: 'Scrivi prima presenti e appunti della riunione: la bozza parte da quelli.' });
  const settings = await getRiunioniSettings(ctx);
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
  const key = await keyFor(ctx, provider);
  try {
    const out = provider === 'claude' ? await claudeText(key, prompt) : await geminiText(key, prompt);
    const text = out.text.trim();
    if (!text) throw new DomainError('INTERNAL', { message: `${PROVIDERS[provider].label} non ha restituito testo. Riprova o usa la bozza semplice.` });
    await getDb().update(meetings).set({ minutes: text, updatedAt: new Date() }).where(eq(meetings.id, m.id));
    await audit(getDb(), ctx, 'meetings.ai_minutes', { entityType: 'meeting', entityId: m.id, after: { provider, model: out.model, input: out.input, output: out.output, truncated: out.truncated } });
    return { minutes: text };
  } catch (error) {
    apiError(provider, error);
  }
}

/** Formati audio che arrivano dal registratore del telefono (MediaRecorder) e che Gemini accetta. */
export const NOTE_AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/aac'] as const;

/**
 * Nota a voce dalla Mini App Telegram: Gemini (chiave personale) la trascrive, chi la manda la rilegge
 * e la salva come appunto per la prossima riunione. Parte solo l'audio, niente altro; non si conserva.
 * Claude non accetta audio: serve la chiave di Gemini.
 */
export async function transcribeNote(ctx: Ctx, audio: Buffer, mimeType: string): Promise<{ text: string }> {
  assertManage(ctx);
  const type = mimeType.split(';')[0].trim().toLowerCase();
  if (!(NOTE_AUDIO_TYPES as readonly string[]).includes(type)) throw new DomainError('VALIDATION', { message: 'Formato audio non supportato.' });
  if (audio.length === 0 || audio.length > 8_000_000) throw new DomainError('VALIDATION', { message: 'La nota deve durare al massimo un paio di minuti.' });
  const key = await keyFor(ctx, 'gemini');
  try {
    const res = await new GoogleGenAI({ apiKey: key, httpOptions: { timeout: 60_000 } }).models.generateContent({
      model: PROVIDERS.gemini.model,
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'Trascrivi in italiano questa nota vocale di un volontario della Pro Loco, da discutere alla prossima riunione. Correggi solo esitazioni e ripetizioni, non aggiungere niente. Rispondi solo con il testo.' },
            { inlineData: { mimeType: type, data: audio.toString('base64') } },
          ],
        },
      ],
      config: { maxOutputTokens: 1000 },
    });
    const text = (res.text ?? '').trim().slice(0, 1000);
    if (!text) throw new DomainError('VALIDATION', { message: 'Non si sente niente: riprova un po’ più vicino al telefono.' });
    return { text };
  } catch (error) {
    apiError('gemini', error);
  }
}

/** true se l'utente ha collegato una chiave di Gemini (per mostrare il tasto "Registra"). */
export async function hasOwnGeminiKey(ctx: Ctx): Promise<boolean> {
  if (!ctx.user) return false;
  const [row] = await getDb().select({ p: userAiKeys.provider }).from(userAiKeys).where(and(eq(userAiKeys.userId, ctx.user.id), eq(userAiKeys.provider, 'gemini')));
  return !!row;
}
