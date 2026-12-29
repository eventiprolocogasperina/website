// Veste grafica unica delle email (29-12-2026): intestazione blu con logo, filo oro, riquadro bianco,
// box evidenziati e piè di pagina con i dati dell'associazione. Funzioni pure: il testo arriva già escapato.

export const FROM_ADDRESS = 'Pro Loco Gasperina <segreteria@prolocogasperina.it>';
/** Mittenti per argomento: l'indirizzo deve essere una casella vera, perché le risposte arrivano lì. */
export const SENDERS = { segreteria: 'segreteria@prolocogasperina.it', iscrizioni: 'iscrizioni@prolocogasperina.it' } as const;
export type Sender = keyof typeof SENDERS;
export const fromFor = (sender: Sender = 'segreteria') => `Pro Loco Gasperina <${SENDERS[sender]}>`;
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

/** Email completa: `content` è HTML già sicuro. */
export function brandShell({ title, content, preheader, accent = BRAND_BLUE, note, sender = 'segreteria' }: { title: string; content: string; preheader?: string; accent?: string; note?: string; sender?: Sender }): string {
  const contact = SENDERS[sender];
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#eef1f6;font-family:${FONT};color:#1c2130;-webkit-text-size-adjust:100%">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f6"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 10px 30px -18px rgba(18,48,122,.45)">
<tr><td style="background:${accent};background-image:linear-gradient(135deg,${accent} 0%,#12307a 100%);padding:22px 28px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:12px;vertical-align:middle"><img src="${emailLogoUrl()}" width="44" height="44" alt="Pro Loco Gasperina" style="display:block;border:0"></td>
<td style="vertical-align:middle;color:#ffffff"><div style="font-size:16px;font-weight:800;letter-spacing:.02em">Pro Loco Gasperina</div><div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:${BRAND_GOLD};font-weight:700">Associazione di promozione sociale</div></td>
</tr></table></td></tr>
<tr><td style="height:4px;background:${BRAND_GOLD};line-height:4px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:28px 28px 8px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.25;color:#111827">${esc(title)}</h1>
${content}
${note ? `<p style="margin:8px 0 0;font-size:13px;line-height:1.5;color:#6b7280">${esc(note)}</p>` : ''}
</td></tr>
<tr><td style="padding:20px 28px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb"><tr><td style="padding-top:14px;font-size:12px;line-height:1.6;color:#6b7280">
<strong style="color:#374151">Pro Loco Gasperina APS</strong> · Via Raffaele Milano snc, 88060 Gasperina (CZ) · C.F. 99330790793<br>
<a href="${base()}" style="color:${accent};text-decoration:none;font-weight:600">prolocogasperina.it</a> · <a href="mailto:${contact}" style="color:${accent};text-decoration:none">${contact}</a> · per qualsiasi domanda rispondi a questa email.
</td></tr></table></td></tr>
</table></td></tr></table></body></html>`;
}

export const P_STYLE = 'font-size:15px;line-height:1.6;margin:0 0 14px;color:#1f2937';
