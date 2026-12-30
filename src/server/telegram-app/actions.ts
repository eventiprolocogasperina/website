import 'server-only';
import { randomUUID } from 'node:crypto';
import { like } from 'drizzle-orm';
import { z } from 'zod';
import { COST_CATEGORIES, COST_PAYMENT_METHODS } from '@/lib/costs';
import { romeDateKey } from '@/lib/dates';
import { parseDiscountRequest, type DiscountDraft } from '@/lib/discounts/quick';
import type { TgOrderCreated } from '@/lib/telegram-app/types';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { gallery, news } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { saveDiscount, quickChangeSession } from '@/server/domain/catalog';
import { createCost } from '@/server/domain/costs';
import { listEditions } from '@/server/domain/editions';
import { DomainError } from '@/server/domain/errors';
import { firstFreeSlug, slugify } from '@/server/domain/notifications/news-bot';
import { runningEditions } from '@/server/domain/notifications/reports';
import { log } from '@/server/log';
import { siteUrl } from '@/server/email/send';
import { uploadPublicImage } from '@/server/storage/public-images';
import { uploadPrivateReceipt } from '@/server/storage/receipts';

/*
 * Scritture della Mini App Telegram. Ognuna passa dal servizio di dominio che usa l'admin, che controlla
 * di nuovo il permesso (§8.2) e scrive nel registro con il nome dell'utente collegato. La conferma
 * ("Sei sicuro?") la chiede l'app prima di chiamare queste funzioni.
 */

// ─── Da fare ──────────────────────────────────────────────────────────────────

export async function admit(ctx: Ctx, body: unknown) {
  const { id, notify } = z.object({ id: z.uuid(), notify: z.boolean().default(true) }).parse(body);
  const { admitMember } = await import('@/server/domain/soci');
  return admitMember(ctx, { id, notify });
}

export async function recordCashFee(ctx: Ctx, body: unknown) {
  const { memberId, year } = z.object({ memberId: z.uuid(), year: z.number().int().min(2000).max(2100) }).parse(body);
  const { recordFeePayment } = await import('@/server/domain/soci');
  return recordFeePayment(ctx, { memberId, year, method: 'cash' });
}

export async function changeSeats(ctx: Ctx, body: unknown) {
  const d = z
    .object({ sessionId: z.uuid(), add: z.number().int().min(1).max(500).optional(), status: z.enum(['open', 'closed']).optional() })
    .refine((v) => (v.add === undefined) !== (v.status === undefined), 'Scegli se aggiungere posti o aprire/chiudere le vendite.')
    .parse(body);
  const res = await quickChangeSession(ctx, d.sessionId, d.add !== undefined ? { addCapacity: d.add } : { status: d.status! });
  const { syncSoldOut } = await import('@/server/domain/editions/handlers');
  await syncSoldOut(res.edition).catch((error) => log.warn('Ricalcolo esaurito non riuscito', { error: error instanceof Error ? error.name : 'errore' }));
  return res;
}

export async function resend(ctx: Ctx, body: unknown) {
  const { orderId } = z.object({ orderId: z.uuid() }).parse(body);
  const { resendTickets } = await import('@/server/domain/orders');
  await resendTickets(ctx, { orderId });
  return { ok: true };
}

// ─── Crea: nuovo ordine ───────────────────────────────────────────────────────

const OrderBody = z
  .object({
    editionId: z.uuid(),
    sessionId: z.uuid().nullish(),
    lines: z.array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(50) })).min(1, 'Scegli almeno un prodotto.').max(20),
    customer: z.object({ name: z.string().trim().max(120), email: z.string().trim().max(200), phone: z.string().trim().max(30) }).partial().nullish(),
    discountCode: z.string().trim().max(40).nullish(),
    note: z.string().trim().max(500).nullish(),
    /** `paylink`: in attesa, il cliente riceve l'email con il link. Altrimenti: pagato ora con questo metodo. */
    mode: z.enum(['paylink', 'cash', 'card_pos', 'bank_transfer']),
    sendTickets: z.boolean().default(false),
    idempotencyKey: z.string().trim().min(8).max(100),
  })
  .superRefine((v, c) => {
    if (v.mode === 'paylink' && !v.customer?.email) c.addIssue({ code: 'custom', path: ['customer'], message: 'Per il link di pagamento serve l’email del cliente.' });
  });

/**
 * Ordine dalla Mini App, come "Nuovo ordine" dell'admin: prezzi, sconto e posti li calcola il server
 * (createOrder controlla orders.edit e il modulo pay-link). Con il link di pagamento parte l'email al
 * cliente; con "pagato" i biglietti partono solo se chi crea l'ordine lo chiede (e può rimandarli).
 */
export async function createOrderFromApp(ctx: Ctx, body: unknown): Promise<TgOrderCreated> {
  const data = OrderBody.parse(body);
  const { createOrder, resendTickets } = await import('@/server/domain/orders');
  const { addOrderNote } = await import('@/server/domain/orders/admin');
  const c = data.customer;
  const customer = c?.email ? { email: c.email, name: c.name || null, phone: c.phone || null } : null;
  const base = {
    editionId: data.editionId,
    lines: data.lines.map((l) => ({ ...l, sessionId: data.sessionId ?? null })),
    sessionId: data.sessionId ?? null,
    customer,
    discountCode: data.discountCode || null,
    idempotencyKey: data.idempotencyKey,
  };
  const res = data.mode === 'paylink' ? await (await import('@/modules/paylink/server')).createPaylinkOrder(ctx, base) : await createOrder(ctx, { ...base, channel: 'admin', payNow: data.mode });
  // Doppio invio: stesso ordine, niente seconda email.
  if (!res.created) return { code: res.code, status: res.status, totalCents: res.totalCents, emailSent: null, payUrl: null };
  await addOrderNote(ctx, { orderId: res.id, body: ['Creato dalla Mini App Telegram', data.note].filter(Boolean).join(' · ') });

  let emailSent: boolean | null = null;
  let link: string | null = null;
  try {
    if (data.mode === 'paylink' && res.status === 'pending') {
      const { payUrl, sendPaylinkEmail } = await import('@/server/email/paylink');
      link = payUrl(res.accessToken);
      emailSent = await sendPaylinkEmail(res.id);
    } else if (data.sendTickets && customer && res.status === 'paid') {
      await resendTickets(ctx, { orderId: res.id });
      emailSent = true;
    }
  } catch (error) {
    log.error('Mini App Telegram: email del nuovo ordine non inviata', { code: res.code, error });
    emailSent = false;
  }
  return { code: res.code, status: res.status, totalCents: res.totalCents, emailSent, payUrl: link };
}

// ─── Crea: codice sconto ──────────────────────────────────────────────────────

/** Edizioni dove l'utente può creare sconti, nel formato del parser condiviso con il comando /sconto. */
async function discountEditions(ctx: Ctx) {
  return (await listEditions())
    .filter((e) => !['archived', 'cancelled', 'concluded'].includes(e.status) && can(ctx, 'catalog.edit', { edition: e.slug }))
    .map((e) => ({ slug: e.slug, title: e.title, status: e.status, startsAt: e.startsOn ? new Date(`${e.startsOn}T12:00:00Z`) : null }));
}

/** Prima di creare: cosa ha capito il sito dal testo scritto a parole (stesse regole del comando /sconto). */
export async function previewDiscount(ctx: Ctx, body: unknown, now = new Date()): Promise<DiscountDraft | { error: string }> {
  const { text, edition } = z.object({ text: z.string().trim().min(2, 'Scrivi lo sconto, ad esempio “10% natale fino al 6/1”.').max(300), edition: z.string().max(100).nullish() }).parse(body);
  const rows = await discountEditions(ctx);
  if (!rows.length) throw new DomainError('FORBIDDEN');
  const chosen = edition ? (rows.find((r) => r.slug === edition) ?? null) : null;
  const running = (await runningEditions()).filter((r) => rows.some((x) => x.slug === r.slug));
  const fallback = chosen ?? (running.length === 1 ? (rows.find((r) => r.slug === running[0].slug) ?? null) : rows.length === 1 ? rows[0] : null);
  return parseDiscountRequest(text, chosen ? [chosen] : rows, { today: romeDateKey(now), fallback });
}

export async function createDiscount(ctx: Ctx, body: unknown) {
  const d = z
    .object({
      edition: z.string().min(1).max(100),
      code: z.string(),
      kind: z.enum(['percent', 'fixed']),
      value: z.number().int().positive(),
      maxUses: z.number().int().positive().nullable(),
      validFrom: z.string().nullable(),
      validUntil: z.string().nullable(),
    })
    .parse(body);
  const { id } = await saveDiscount(ctx, d.edition, null, { code: d.code, kind: d.kind, value: d.value, maxUses: d.maxUses, validFrom: d.validFrom, validUntil: d.validUntil, appliesToProductIds: [], active: true });
  return { id, code: d.code.trim().toUpperCase() };
}

// ─── Crea: notizia ────────────────────────────────────────────────────────────

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const MAX_IMAGE_BYTES = 12_000_000;

async function imageOf(file: FormDataEntryValue | null): Promise<Buffer | null> {
  if (!file || typeof file === 'string' || file.size === 0) return null;
  if (!IMAGE_TYPES.includes(file.type)) throw new DomainError('VALIDATION', { message: 'Manda una foto (JPG, PNG, WebP o HEIC).' });
  if (file.size > MAX_IMAGE_BYTES) throw new DomainError('VALIDATION', { message: 'La foto è troppo grande (massimo 12 MB).' });
  return Buffer.from(await file.arrayBuffer());
}

export const NEWS_APP_FOLDER = 'pro-loco-gasperina/notizie';

export async function createNews(ctx: Ctx, form: FormData) {
  if (!can(ctx, 'content.edit')) throw new DomainError('FORBIDDEN');
  const d = z
    .object({
      title: z.string().trim().min(3, 'Scrivi un titolo.').max(200),
      content: z.string().trim().min(10, 'Scrivi qualche riga di testo.').max(10_000),
      featured: z.enum(['0', '1']).default('0'),
    })
    .parse({ title: form.get('title'), content: form.get('content'), featured: form.get('featured') ?? '0' });
  const photo = await imageOf(form.get('photo'));
  const id = `app-${randomUUID()}`;
  const coverImage = photo ? (await uploadPublicImage(photo, NEWS_APP_FOLDER, id)).url : null;
  const db = getDb();
  const base = slugify(d.title);
  const slug = firstFreeSlug(base, (await db.select({ slug: news.slug }).from(news).where(like(news.slug, `${base}%`))).map((r) => r.slug));
  const row = { id, slug, title: d.title, content: d.content, coverImage, featured: d.featured === '1', author: 'Pro Loco Gasperina', publishedAt: new Date().toISOString() };
  await db.insert(news).values(row);
  await audit(db, ctx, 'news.published_from_app', { entityType: 'news', entityId: id, after: { slug, title: d.title, featured: row.featured, coverImage } });
  return { slug, url: `${siteUrl()}/notizie/${slug}` };
}

// ─── Crea: spesa ──────────────────────────────────────────────────────────────

export async function createExpense(ctx: Ctx, form: FormData) {
  const d = z
    .object({
      edition: z.string().max(100).nullish().transform((v) => v || null),
      spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data non valida.'),
      category: z.enum(COST_CATEGORIES, { message: 'Scegli una categoria.' }),
      description: z.string(),
      supplier: z.string().nullish(),
      amount: z.string().regex(/^\d{1,7}([.,]\d{1,2})?$/, 'Scrivi l’importo, ad esempio 12,50.'),
      paymentMethod: z.enum(COST_PAYMENT_METHODS),
      paid: z.enum(['0', '1']),
    })
    .parse(Object.fromEntries(['edition', 'spentOn', 'category', 'description', 'supplier', 'amount', 'paymentMethod', 'paid'].map((k) => [k, form.get(k) ?? undefined])));
  const amountCents = Math.round(Number(d.amount.replace(',', '.')) * 100);
  // Prima il permesso, poi il caricamento: una ricevuta non deve finire su Cloudinary per niente.
  if (!can(ctx, 'costs.write', d.edition ? { edition: d.edition } : {})) throw new DomainError('FORBIDDEN');
  const file = form.get('receipt');
  let attachment = null;
  if (file && typeof file !== 'string' && file.size > 0) {
    const isPdf = file.type === 'application/pdf';
    if (!isPdf && !IMAGE_TYPES.includes(file.type)) throw new DomainError('VALIDATION', { message: 'Lo scontrino va mandato come foto o PDF.' });
    if (file.size > MAX_IMAGE_BYTES) throw new DomainError('VALIDATION', { message: 'Il file è troppo grande (massimo 12 MB).' });
    attachment = await uploadPrivateReceipt(Buffer.from(await file.arrayBuffer()), isPdf);
  }
  const { id } = await createCost(ctx, d.edition, {
    spentOn: d.spentOn,
    category: d.category,
    description: d.description,
    supplier: d.supplier ?? null,
    amountCents,
    paymentMethod: d.paymentMethod,
    paid: d.paid === '1',
    attachment,
    notes: 'Registrata dalla Mini App Telegram',
  });
  return { id, amountCents };
}

// ─── Crea: foto dell'evento ───────────────────────────────────────────────────

export const ALBUM_FOLDER = 'pro-loco-gasperina/album';
const MAX_PHOTOS = 10;

/**
 * Foto scattate durante l'evento: vanno su Cloudinary e nella galleria del sito con categoria uguale
 * allo slug dell'edizione. Compaiono nei blocchi "Grazie e ricordi" e "Community" che usano quella
 * categoria, e si tolgono da Sito › Galleria.
 */
export async function addPhotos(ctx: Ctx, form: FormData) {
  const slug = z.string().min(1).max(100).parse(form.get('edition'));
  const edition = (await listEditions()).find((e) => e.slug === slug);
  if (!edition) throw new DomainError('NOT_FOUND');
  if (!can(ctx, 'content.edit') && !can(ctx, 'photos.moderate', { edition: slug })) throw new DomainError('FORBIDDEN');
  const files = form.getAll('photos').slice(0, MAX_PHOTOS + 1);
  if (files.length > MAX_PHOTOS) throw new DomainError('VALIDATION', { message: `Al massimo ${MAX_PHOTOS} foto per volta.` });
  const images = (await Promise.all(files.map(imageOf))).filter((b): b is Buffer => !!b);
  if (!images.length) throw new DomainError('VALIDATION', { message: 'Scegli almeno una foto.' });
  const category = galleryCategory(slug);
  const uploaded = await Promise.all(images.map((img) => uploadPublicImage(img, `${ALBUM_FOLDER}/${category}`)));
  const db = getDb();
  const at = Date.now();
  await db.insert(gallery).values(
    uploaded.map((u, i) => ({ id: `app-${at}-${i}-${randomUUID().slice(0, 8)}`, src: u.url, alt: `${edition.title}: foto dell’evento`, category, width: u.width, height: u.height })),
  );
  await audit(db, ctx, 'gallery.photos_added', { entityType: 'gallery', entityId: category, edition: slug, after: { count: uploaded.length } });
  return { added: uploaded.length, category };
}

/** La categoria della galleria è lunga al massimo 50 caratteri (colonna varchar(50)). */
export const galleryCategory = (slug: string) => slug.slice(0, 50);

// ─── Crea: avviso, appunti ────────────────────────────────────────────────────

export async function publishNotice(ctx: Ctx, body: unknown) {
  const { saveSiteNotice, clearSiteNotice, NOTICE_CACHE_TAG } = await import('@/server/domain/site/notice');
  const { revalidateTag } = await import('next/cache');
  const d = z.object({ clear: z.literal(true) }).safeParse(body);
  if (d.success) await clearSiteNotice(ctx);
  else await saveSiteNotice(ctx, z.object({ text: z.string(), href: z.string().nullish(), tone: z.enum(['info', 'warning', 'danger']), hours: z.number().int() }).parse(body));
  revalidateTag(NOTICE_CACHE_TAG, { expire: 0 });
  return { ok: true };
}

export async function addNote(ctx: Ctx, body: unknown) {
  const { addQuickNote } = await import('@/server/domain/riunioni');
  return addQuickNote(ctx, z.object({ text: z.string() }).parse(body));
}

export async function transcribe(ctx: Ctx, form: FormData) {
  const file = form.get('audio');
  if (!file || typeof file === 'string') throw new DomainError('VALIDATION', { message: 'Registrazione mancante.' });
  const { transcribeNote } = await import('@/server/domain/riunioni/ai');
  return transcribeNote(ctx, Buffer.from(await file.arrayBuffer()), file.type || 'audio/webm');
}
