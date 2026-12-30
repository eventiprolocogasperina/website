// Veste grafica unica delle email (29-12-2026): intestazione blu con logo, filo oro, riquadro bianco,
// box evidenziati e piè di pagina con i dati dell'associazione. Funzioni pure: il testo arriva già escapato.
// 30-12-2026: con `look` le email di un'edizione prendono la testata dell'evento (event-look.ts).
import type { EventLook } from './event-look';

export const FROM_ADDRESS = 'Pro Loco Gasperina <info@prolocogasperina.it>';
/** Mittenti per argomento: l'indirizzo deve essere una casella vera, perché le risposte arrivano lì. */
export const SENDERS = { info: 'info@prolocogasperina.it', iscrizioni: 'iscrizioni@prolocogasperina.it' } as const;
export type Sender = keyof typeof SENDERS;
export const fromFor = (sender: Sender = 'info') => `Pro Loco Gasperina <${SENDERS[sender]}>`;
export const BRAND_BLUE = '#1b4baa';
export const BRAND_GOLD = '#e8be50';

const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const base = () => (process.env.NEXT_PUBLIC_BASE_URL || 'https://www.prolocogasperina.it').replace(/\/$/, '');
export const emailLogoUrl = () => `${base()}/email/logo.png`;

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export type EmailButton = { label: string; url: string; primary?: boolean };

export function buttonsHtml(buttons: EmailButton[], accent = BRAND_BLUE): string {
  if (!buttons.length) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td>${buttons
    .map((b) =>
      b.primary === false
        ? `<a href="${esc(b.url)}" style="display:inline-block;background:#ffffff;color:${accent};text-decoration:none;font-weight:700;font-size:15px;padding:11px 20px;border-radius:999px;border:2px solid ${accent};margin:0 8px 8px 0">${esc(b.label)}</a>`
        : `<a href="${esc(b.url)}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 24px;border-radius:999px;margin:0 8px 8px 0">${esc(b.label)}</a>`,
    )
    .join('')}</td></tr></table>`;
}

/** Riquadro evidenziato: un codice grande o righe "etichetta: valore". Valori già testo semplice. */
export function boxHtml(opts: { label?: string; big?: string; rows?: Array<[string, string]> }, accent = BRAND_BLUE): string {
  const big = opts.big ? `<div style="font-size:30px;font-weight:800;letter-spacing:.18em;color:${accent};margin:4px 0 2px">${esc(opts.big)}</div>` : '';
  const label = opts.label ? `<div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#6b7280;font-weight:700">${esc(opts.label)}</div>` : '';
  const rows = (opts.rows ?? [])
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;font-size:13px;color:#6b7280;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:4px 0;font-size:15px;font-weight:600;color:#111827">${esc(v)}</td></tr>`)
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px;background:#f1f5fd;border-radius:14px;border-left:4px solid ${BRAND_GOLD}"><tr><td style="padding:16px 18px">${label}${big}${rows ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:${label || big ? 8 : 0}px">${rows}</table>` : ''}</td></tr></table>`;
}

export const SOCIAL = { instagram: 'https://www.instagram.com/prolocogasperina_aps/', facebook: 'https://www.facebook.com/prolocogasperina/' } as const;
const SERIF = "Georgia,'Times New Roman',serif";

/** Testata dell'associazione (blu con logo) o, con `look`, quella dell'evento (foto, logo, colori). */
function headerHtml(accent: string, look?: EventLook): string {
  if (!look) {
    return `<tr><td style="background:${accent};background-image:linear-gradient(135deg,${accent} 0%,#12307a 100%);padding:22px 28px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:12px;vertical-align:middle"><img src="${emailLogoUrl()}" width="44" height="44" alt="Pro Loco Gasperina" style="display:block;border:0"></td>
<td style="vertical-align:middle;color:#ffffff"><div style="font-size:16px;font-weight:800;letter-spacing:.02em">Pro Loco Gasperina</div><div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:${BRAND_GOLD};font-weight:700">Associazione di promozione sociale</div></td>
</tr></table></td></tr>
<tr><td style="height:4px;background:${BRAND_GOLD};line-height:4px;font-size:0">&nbsp;</td></tr>`;
  }
  const cover = look.coverUrl ? `<tr><td style="padding:0;font-size:0;line-height:0"><img src="${esc(look.coverUrl)}" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0"></td></tr>` : '';
  const mark = look.logoUrl
    ? `<img src="${esc(look.logoUrl)}" width="260" alt="${esc(look.title)}" style="display:block;margin:0 auto;border:0;width:260px;max-width:80%;height:auto">`
    : `<div style="font-family:${look.serif ? SERIF : FONT};font-size:26px;font-weight:800;color:${look.headerDark ? '#ffffff' : look.ink}">${esc(look.title)}</div>`;
  return `${cover}<tr><td align="center" style="background:${look.headerBg};padding:26px 24px 24px">${mark}</td></tr>
<tr><td style="height:6px;background:${look.stripe};line-height:6px;font-size:0">&nbsp;</td></tr>`;
}

/**
 * Email completa: `content` è HTML già sicuro. Con `look` prende la veste dell'evento; `centered`
 * centra titolo e apertura (email dei biglietti), `chip` è l'etichetta verde sopra il titolo.
 */
export function brandShell({ title, content, preheader, accent, note, sender = 'info', look, centered, chip, footerNote }: { title: string; content: string; preheader?: string; accent?: string; note?: string; sender?: Sender; look?: EventLook | null; centered?: boolean; chip?: string; footerNote?: string }): string {
  const contact = SENDERS[sender];
  const ev = look ?? undefined;
  const color = accent ?? ev?.accent ?? BRAND_BLUE;
  const bg = ev?.surface ?? '#eef1f6';
  const ink = ev?.ink ?? '#111827';
  const link = `color:${color};text-decoration:none;font-weight:700`;
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${bg};font-family:${FONT};color:#1c2130;-webkit-text-size-adjust:100%">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${bg}"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
${ev ? `<tr><td align="center" style="padding:0 0 14px;font-size:12px;color:#6b7280"><img src="${emailLogoUrl()}" width="22" height="22" alt="" style="vertical-align:middle;border:0;margin-right:6px">Pro Loco Gasperina APS presenta</td></tr>` : ''}
<tr><td style="background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 14px 34px -20px ${ev?.glow ?? 'rgba(18,48,122,.45)'}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${headerHtml(color, ev)}
<tr><td style="padding:28px 28px 8px"${centered ? ' align="center"' : ''}>
${chip ? `<div style="display:inline-block;background:#ecfdf5;color:#047857;font-size:12px;font-weight:700;padding:5px 12px;border-radius:999px;letter-spacing:.04em;margin-bottom:12px">✓ ${esc(chip)}</div>` : ''}
<h1 style="margin:0 0 14px;font-family:${ev?.serif ? SERIF : FONT};font-size:${centered ? 26 : 22}px;line-height:1.25;color:${ink}">${esc(title)}</h1>
${content}
${note ? `<p style="margin:8px 0 0;font-size:13px;line-height:1.5;color:#6b7280">${esc(note)}</p>` : ''}
</td></tr>
<tr><td style="padding:18px 28px 26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb"><tr>
<td width="52" style="padding-top:16px;vertical-align:top"><img src="${emailLogoUrl()}" width="40" height="40" alt="Pro Loco Gasperina" style="display:block;border:0"></td>
<td style="padding-top:16px;font-size:12px;line-height:1.6;color:#6b7280">
<strong style="color:#374151">Pro Loco Gasperina APS</strong> · Via Raffaele Milano snc, 88060 Gasperina (CZ) · C.F. 99330790793<br>
Per qualsiasi domanda rispondi a questa email o scrivi a <a href="mailto:${contact}" style="${link}">${contact}</a>.<br>
<a href="${SOCIAL.instagram}" style="${link}">Instagram</a> · <a href="${SOCIAL.facebook}" style="${link}">Facebook</a> · <a href="${base()}" style="${link}">prolocogasperina.it</a>
</td></tr></table></td></tr>
</table></td></tr>
${footerNote ? `<tr><td align="center" style="padding:14px 10px 0;font-size:11px;color:#9ca3af">${esc(footerNote)}</td></tr>` : ''}
</table></td></tr></table></body></html>`;
}

export const P_STYLE = 'font-size:15px;line-height:1.6;margin:0 0 14px;color:#1f2937';
