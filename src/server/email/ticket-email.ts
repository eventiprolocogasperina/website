// Email dei biglietti (30-12-2026): veste dell'evento, biglietto con data, QR e codice, pulsanti,
// consigli "Prima di venire" (facoltativi, per edizione), riepilogo e allegati. Funzioni pure.
import type { TicketTip } from '@/lib/ticket-email';
import { brandShell, esc } from './brand';
import type { EventLook } from './event-look';

export type TicketEmailProps = {
  reason: 'paid' | 'resent';
  look: EventLook;
  /** Nome di battesimo per il saluto, se c'è. */
  firstName: string | null;
  code: string;
  editionTitle: string;
  /** Giorno per il riquadro a calendario: "SAB", "24", "OTT". */
  day: { dow: string; day: string; month: string } | null;
  when: string | null;
  opening: string | null;
  location: string | null;
  qrSrc: string;
  qrNote: string;
  /** Testo del modello "Conferma ordine", già HTML sicuro. */
  introHtml: string;
  myTicketsUrl: string;
  calendarUrl: string | null;
  mapsUrl: string | null;
  attachment: { label: string; url: string } | null;
  tips: TicketTip[];
  rulesUrl: string | null;
  lines: Array<{ label: string; amount: string }>;
  discountLabel: string | null;
  totalTitle: string;
  total: string;
  attachmentsNote: string;
};

const pill = (label: string, url: string, look: EventLook, primary = false) =>
  primary
    ? `<a href="${esc(url)}" style="display:inline-block;background:${look.accent};color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 26px;border-radius:999px;margin:0 6px 10px">${esc(label)}</a>`
    : `<a href="${esc(url)}" style="display:inline-block;background:#ffffff;color:${look.accent};text-decoration:none;font-weight:700;font-size:14px;padding:10px 18px;border-radius:999px;border:2px solid ${look.border};margin:0 4px 8px">${esc(label)}</a>`;

const sectionTitle = (t: string, look: EventLook) => `<div style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:${look.accent};font-weight:800;margin:0 0 6px">${esc(t)}</div>`;

export function ticketEmailHtml(p: TicketEmailProps): { title: string; html: string } {
  const L = p.look;
  const title = p.reason === 'resent' ? `I tuoi biglietti per ${p.editionTitle}` : p.firstName ? `Ci vediamo a ${p.editionTitle}, ${p.firstName}!` : `Ci vediamo a ${p.editionTitle}!`;
  const dayBox = p.day
    ? `<td width="80" style="vertical-align:top"><table role="presentation" cellpadding="0" cellspacing="0" style="background:${L.accent};border-radius:14px;width:68px"><tr><td align="center" style="padding:8px 4px;color:#ffffff"><div style="font-size:11px;font-weight:700;letter-spacing:.12em">${esc(p.day.dow)}</div><div style="font-size:28px;font-weight:800;line-height:1.05">${esc(p.day.day)}</div><div style="font-size:11px;font-weight:700;letter-spacing:.12em">${esc(p.day.month)}</div></td></tr></table></td>`
    : '';
  const facts = [p.opening ?? p.when, p.location].filter(Boolean) as string[];
  const ticket = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:2px solid ${L.border};border-radius:18px;background:${L.softer};margin:8px 0 18px;text-align:left">
<tr><td style="padding:18px 20px 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${dayBox}
<td style="vertical-align:top"><div style="font-size:17px;font-weight:800;color:${L.ink}">${esc(p.editionTitle)}</div>${p.when && p.opening ? `<div style="font-size:14px;color:#374151;margin-top:3px">${esc(p.when)}</div>` : ''}${facts.map((f) => `<div style="font-size:14px;color:#374151;margin-top:3px">${esc(f)}</div>`).join('')}</td>
</tr></table></td></tr>
<tr><td style="border-top:2px dashed ${L.border};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td align="center" style="padding:20px 20px 16px">
<img src="${esc(p.qrSrc)}" width="200" height="200" alt="QR del biglietto ${esc(p.code)}" style="display:block;border:0;background:#ffffff;padding:8px;border-radius:10px">
<div style="margin-top:10px;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#6b7280;font-weight:700">Codice ordine</div>
<div style="font-size:24px;font-weight:800;letter-spacing:.14em;color:${L.accent}">${esc(p.code)}</div>
<div style="margin-top:6px;font-size:13px;line-height:1.5;color:#6b7280">${esc(p.qrNote)}</div>
</td></tr></table>`;
  const buttons = [
    pill('Apri i miei biglietti', p.myTicketsUrl, L, true),
    '<br>',
    p.calendarUrl ? pill('📅 Aggiungi al calendario', p.calendarUrl, L) : '',
    p.mapsUrl ? pill('🗺️ Come arrivare', p.mapsUrl, L) : '',
    p.attachment ? pill(p.attachment.label, p.attachment.url, L) : '',
  ].join('');
  const tipRows = [
    ...p.tips.map((t) => ({ icon: t.icon, title: t.title, html: esc(t.text) })),
    ...(p.rulesUrl ? [{ icon: '📜', title: 'Regolamento', html: `Foto, comportamento e rinvii: <a href="${esc(p.rulesUrl)}" style="color:${L.accent};font-weight:700">leggilo qui</a>.` }] : []),
  ];
  // "Prima di venire" solo se l'edizione ha consigli o un regolamento: vuoto non si mostra.
  const tips = tipRows.length
    ? `<div style="text-align:left;margin:10px 0 18px">${sectionTitle('Prima di venire', L)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${tipRows
        .map((t) => `<tr><td width="34" style="vertical-align:top;padding:6px 0;font-size:18px">${esc(t.icon || '•')}</td><td style="padding:6px 0;font-size:14px;line-height:1.45;color:#374151"><strong style="color:${L.ink}">${esc(t.title)}</strong>${t.html ? `<br>${t.html}` : ''}</td></tr>`)
        .join('')}</table></div>`
    : '';
  const cell = 'padding:7px 0;border-bottom:1px solid #eef0f3';
  const summary = `<div style="text-align:left;margin:6px 0 0">${sectionTitle('Riepilogo', L)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;color:#374151">
${p.lines.map((l) => `<tr><td style="${cell}">${esc(l.label)}</td><td align="right" style="${cell};white-space:nowrap">${esc(l.amount)}</td></tr>`).join('')}
${p.discountLabel ? `<tr><td colspan="2" style="${cell}">${esc(p.discountLabel)}</td></tr>` : ''}
<tr><td style="padding:10px 0 0;font-weight:800;color:#111827;font-size:16px">${esc(p.totalTitle)}</td><td align="right" style="padding:10px 0 0;font-weight:800;color:#111827;font-size:16px;white-space:nowrap">${esc(p.total)}</td></tr>
</table>
<p style="margin:14px 0 0;font-size:13px;color:#6b7280;line-height:1.5">${esc(p.attachmentsNote)} Il link “I miei biglietti” è personale: non inoltrarlo.</p></div>`;

  const content = `<div style="text-align:center">${p.introHtml}</div>${ticket}<div style="text-align:center;margin:0 0 10px">${buttons}</div>${tips}${summary}`;
  const html = brandShell({
    title,
    look: L,
    centered: true,
    chip: p.reason === 'resent' ? 'Biglietti validi' : 'Pagamento ricevuto',
    preheader: `${p.code} · biglietti in allegato e su “I miei biglietti”`,
    content,
    footerNote: `Hai ricevuto questa email per l’ordine ${p.code} su prolocogasperina.it.`,
  });
  return { title, html };
}

// ─── Calendario ──────────────────────────────────────────────────────────────

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

export type CalendarEvent = { uid: string; title: string; start: Date; end: Date | null; location: string | null; url: string };

/** Fine dell'evento: quella salvata, altrimenti 3 ore dopo l'inizio. */
const endOf = (e: CalendarEvent) => (e.end && e.end > e.start ? e.end : new Date(e.start.getTime() + 3 * 3600_000));

/** File .ics allegato: Apple Mail, Outlook e Gmail offrono "Aggiungi al calendario". */
export function icsFile(e: CalendarEvent, now = new Date()): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Pro Loco Gasperina//Biglietti//IT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${e.uid}@prolocogasperina.it`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(e.start)}`,
    `DTEND:${icsDate(endOf(e))}`,
    `SUMMARY:${icsText(e.title)}`,
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
    `DESCRIPTION:${icsText(`I tuoi biglietti: ${e.url}`)}`,
    `URL:${e.url}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

/** Link "Aggiungi a Google Calendar" per il pulsante. Senza il link personale: l'indirizzo passa da Google. */
export function googleCalendarUrl(e: CalendarEvent): string {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: `${icsDate(e.start)}/${icsDate(endOf(e))}`, ...(e.location ? { location: e.location } : {}) });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** Riquadro a calendario in italiano, ora di Roma: { dow: 'SAB', day: '24', month: 'OTT' }. */
export function dayParts(d: Date): { dow: string; day: string; month: string } {
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', ...o }).format(d).replace('.', '').toUpperCase();
  return { dow: part({ weekday: 'short' }).slice(0, 3), day: part({ day: 'numeric' }), month: part({ month: 'short' }).slice(0, 3) };
}
