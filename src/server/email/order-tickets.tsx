import 'server-only';
import { renderToBuffer } from '@react-pdf/renderer';
import { eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { formatDate, formatDateTime, romeTime } from '@/lib/dates';
import { editionTheme } from '@/lib/edition-theme';
import { formatMoney } from '@/lib/money';
import { OrderTicketsPdf, type OrderTicketsPdfData } from '@/lib/tickets/OrderTicketsPdf';
import { orderSummary } from '@/lib/tickets/order-summary';
import { getDb } from '@/server/db/client';
import { ordersV2 } from '@/server/db/schema';
import { getOrderByToken, type MyOrder } from '@/server/domain/checkout/my-tickets';
import { log } from '@/server/log';
import { attachmentPdf } from './attachment-pdf';
import { emailAsset, eventLook } from './event-look';
import { pdfImage } from './pdf-image';
import { dayParts, googleCalendarUrl, icsFile, ticketEmailHtml, type CalendarEvent } from './ticket-email';
import { siteUrl, type Email } from './send';
import type { TemplateVars } from '@/server/domain/email-templates/defaults';
import { resolveTemplate, varsForOrder } from '@/server/domain/email-templates';
import { sendLoggedEmail } from '@/server/domain/email-templates/log';
import { PARAGRAPH_STYLE, renderBodyHtml, renderText } from '@/server/domain/email-templates/render';

/** Colori dell'edizione nei biglietti e nell'email: dal tema del format (series.theme), mai dallo slug (§1.1). */
export const pdfColorsFor = (o: Pick<MyOrder, 'edition'>) => {
  const t = editionTheme(o.edition.theme);
  return { accent: t.accent, header: t.pdfHeader, highlight: t.brand };
};

const QR_OPTS = { errorCorrectionLevel: 'M', margin: 1, color: { dark: '#1a1a1a', light: '#ffffff' } } as const;
const qr = (data: string, width = 220) => QRCode.toDataURL(data, { ...QR_OPTS, width });

/** Nome dell'immagine in linea del QR nell'email (`cid:`): Gmail e Outlook bloccano le immagini `data:`. */
export const EMAIL_QR_CID = 'biglietto-qr';

export const myTicketsUrl = (token: string) => `${siteUrl()}/i-miei-biglietti/${token}`;

/** Logo Pro Loco (bianco, per la testata scura): c'è sempre, anche quando il format non ha un logo. */
const logo = () => pdfImage('/img/logo_white_fg.png');

const whenOf = (o: MyOrder) => (o.session ? formatDateTime(o.session.startsAt) : o.edition.startsAt ? formatDateTime(o.edition.startsAt) : null);

/** PDF dei biglietti validi dell'ordine. */
export async function renderOrderPdf(o: MyOrder): Promise<Buffer> {
  const valid = o.tickets.filter((t) => t.status !== 'void');
  const unit = new Map(o.lines.map((l) => [l.name, l.unitPriceCents]));
  const data: OrderTicketsPdfData = {
    code: o.code,
    editionTitle: o.edition.title,
    location: o.edition.location,
    when: whenOf(o),
    buyerName: o.customer?.name ?? null,
    issuedOn: formatDate(o.paidAt ?? o.createdAt),
    ...orderSummary(o),
    tickets: await Promise.all(
      valid.map(async (t) => ({ id: t.id, name: t.name, when: t.sessionLabel, priceLabel: formatMoney(unit.get(t.name) ?? 0), qrDataUri: await qr(t.qrToken) })),
    ),
    otherLines: o.lines.filter((l) => !valid.some((t) => t.name === l.name)).map((l) => ({ name: l.name, quantity: l.quantity, totalLabel: formatMoney(l.totalCents) })),
    ...pdfColorsFor(o),
    logo: await logo(),
    // Logo del format per fondo scuro (o quello normale): locale o https, scaricato con un limite di tempo.
    eventLogo: await pdfImage(o.edition.brand.logoOnDark),
    opening: o.session ? `Ingresso dalle ore ${romeTime(o.session.startsAt)}` : o.edition.startsAt ? `Apertura dalle ore ${romeTime(o.edition.startsAt)}` : null,
  };
  return renderToBuffer(<OrderTicketsPdf data={data} />);
}

export type ConfirmationTemplate = { subject: string; body: string };

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Cosa copre il QR mostrato nell'email: un biglietto solo o il primo di tanti. */
function qrNote(validCount: number): string {
  if (validCount <= 1) return 'Mostralo all’ingresso, dal telefono o stampato.';
  return `Questo è il primo di ${validCount} biglietti: tutti i QR sono nel PDF allegato e su “I miei biglietti”.`;
}

/**
 * Oggetto, HTML, testo e allegati in linea dell'email di conferma con il modello dato: per l'invio e
 * per l'anteprima in admin (che non ha allegati: lì il QR resta un'immagine data:).
 */
export async function renderConfirmation(o: MyOrder, reason: 'paid' | 'resent', template: ConfirmationTemplate, vars: TemplateVars = varsForOrder(o), opts: { inlineQr?: boolean } = {}) {
  const valid = o.tickets.filter((t) => t.status !== 'void');
  const qrData = valid[0] ? valid[0].qrToken : o.code;
  // Nell'email vera il QR è un allegato in linea (cid:), che Gmail e Outlook mostrano.
  const inlineQr = opts.inlineQr ?? true;
  const attachments: NonNullable<Email['attachments']> = inlineQr
    ? [{ filename: 'qr-biglietto.png', content: await QRCode.toBuffer(qrData, { ...QR_OPTS, width: 400 }), contentType: 'image/png', contentId: EMAIL_QR_CID }]
    : [];

  const settings = o.edition.ticketEmail;
  const start = o.session?.startsAt ?? o.edition.startsAt;
  const end = o.session ? o.session.endsAt : o.edition.endsAt;
  const location = o.edition.map?.address ?? o.edition.location;
  const calendar: CalendarEvent | null = start ? { uid: o.code, title: o.edition.title, start, end, location, url: myTicketsUrl(o.accessToken) } : null;
  if (calendar && inlineQr) attachments.push({ filename: 'evento.ics', content: Buffer.from(icsFile(calendar)), contentType: 'text/calendar; charset=utf-8; method=PUBLISH' });
  const mapsUrl = o.edition.map?.url ?? (o.edition.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.edition.location)}` : null);
  const attachment = settings.attachment ? { label: settings.attachment.label, url: emailAsset(settings.attachment.url)! } : null;

  const summary = orderSummary(o);
  const files = [`biglietti-${o.code}.pdf (${plural(valid.length, 'biglietto', 'biglietti')})`, ...(settings.attachment ? [`${settings.attachment.label} (PDF)`] : []), ...(calendar ? ['l’evento per il calendario'] : [])];
  const { html } = ticketEmailHtml({
    reason,
    look: eventLook({ title: o.edition.title, theme: o.edition.theme, brand: o.edition.brand, coverImage: o.edition.coverImage, emailCover: settings.cover }),
    firstName: o.customer?.name?.trim().split(/\s+/)[0] ?? null,
    code: o.code,
    editionTitle: o.edition.title,
    day: start ? dayParts(start) : null,
    // Nel biglietto la data senza ora: l'ora è nella riga "Ingresso dalle ore…".
    when: start ? formatDate(start) : null,
    opening: o.session ? `Ingresso dalle ore ${romeTime(o.session.startsAt)}` : o.edition.startsAt ? `Apertura dalle ore ${romeTime(o.edition.startsAt)}` : null,
    location,
    qrSrc: inlineQr ? `cid:${EMAIL_QR_CID}` : await qr(qrData, 400),
    qrNote: qrNote(valid.length),
    introHtml: renderBodyHtml(template.body, vars, `${PARAGRAPH_STYLE};color:#4b5563`),
    myTicketsUrl: myTicketsUrl(o.accessToken),
    calendarUrl: calendar ? googleCalendarUrl(calendar) : null,
    mapsUrl,
    attachment,
    tips: settings.tips,
    rulesUrl: o.edition.rulesUrl ? emailAsset(o.edition.rulesUrl) : null,
    lines: o.lines.map((l) => ({ label: `${l.quantity}× ${l.name}${l.sessionLabel ? ` · ${l.sessionLabel}` : ''}`, amount: formatMoney(l.totalCents) })),
    discountLabel: summary.discountLabel,
    totalTitle: summary.totalTitle,
    total: formatMoney(o.totalCents),
    attachmentsNote: `In allegato: ${files.join(', ')}.`,
  });
  const text = [
    renderText(template.body, vars),
    `Codice ordine: ${o.code}`,
    whenOf(o) ? `Quando: ${whenOf(o)}` : '',
    location ? `Dove: ${location}` : '',
    ...o.lines.map((l) => `${l.quantity}× ${l.name}: ${formatMoney(l.totalCents)}`),
    summary.discountLabel ?? '',
    `${summary.totalTitle}: ${formatMoney(o.totalCents)}`,
    `I miei biglietti: ${myTicketsUrl(o.accessToken)}`,
    ...settings.tips.map((t) => `${t.title}${t.text ? `: ${t.text}` : ''}`),
    attachment ? `${attachment.label}: ${attachment.url}` : '',
    mapsUrl ? `Come arrivare: ${mapsUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return { subject: renderText(template.subject, vars), html, text, attachments };
}

/**
 * Email con i biglietti in PDF: alla conferma del pagamento (`order.paid`) e quando lo staff li rimanda.
 * Il testo è il modello "Conferma ordine" dell'edizione (o globale, o predefinito), letto al momento
 * dell'invio. Restituisce false se l'ordine non ha un'email o non ha biglietti validi.
 */
export async function sendOrderTickets(orderId: string, opts: { reason: 'paid' | 'resent' } = { reason: 'paid' }): Promise<boolean> {
  const [row] = await getDb().select({ token: ordersV2.accessToken, editionId: ordersV2.editionId }).from(ordersV2).where(eq(ordersV2.id, orderId));
  const o = row ? await getOrderByToken(row.token) : null;
  if (!row || !o?.customer?.email) return false;
  const valid = o.tickets.filter((t) => t.status !== 'void');
  if (!valid.length && opts.reason === 'paid' && !o.lines.length) return false;

  const template = await resolveTemplate('confirmation', row.editionId);
  const extra = o.edition.ticketEmail.attachment;
  const [pdf, email, extraPdf] = await Promise.all([renderOrderPdf(o), renderConfirmation(o, opts.reason, template), extra ? attachmentPdf(extra.url) : null]);
  const ok = await sendLoggedEmail(
    {
      to: o.customer.email,
      ...email,
      attachments: [
        ...email.attachments,
        { filename: `biglietti-${o.code}.pdf`, content: pdf },
        ...(extra && extraPdf ? [{ filename: `${extra.label.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'allegato'}.pdf`, content: extraPdf }] : []),
      ],
    },
    { templateKey: 'confirmation', editionId: row.editionId, orderId },
  );
  if (!ok) log.error('Email dei biglietti non inviata', { code: o.code });
  return ok;
}
