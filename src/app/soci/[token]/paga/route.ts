import { NextResponse } from 'next/server';
import { isDomainError } from '@/server/domain/errors';
import { startFeePayment } from '@/server/domain/soci';
import { siteUrl } from '@/server/email/send';
import { paymentForm } from '@/server/integrations/nexi';
import { log } from '@/server/log';

export const dynamic = 'force-dynamic';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Pagamento della quota (domanda o rinnovo): pagina che invia subito il modulo firmato a Nexi.
 * Codice e importo arrivano dal database (§18.1), mai dalla richiesta.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return new NextResponse('Pagina non trovata.', { status: 404 });
  const back = `${siteUrl()}/soci/${token}`;
  let form;
  try {
    const fee = await startFeePayment(token);
    form = paymentForm({ code: fee.code, totalCents: fee.totalCents });
  } catch (error) {
    if (isDomainError(error)) return NextResponse.redirect(error.code === 'NOT_FOUND' ? `${siteUrl()}/soci` : back, 303);
    log.error('Pagamento della quota socio non avviato', { error });
    return NextResponse.redirect(`${back}?esito=errore`, 303);
  }
  form.fields.url_back = `${back}?esito=annullato`;
  const inputs = Object.entries(form.fields)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join('');
  const html = `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Pagamento sicuro</title>
<style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#f6f7fb;color:#151a2b}main{text-align:center;padding:24px}button{margin-top:16px;font:inherit;padding:12px 20px;border-radius:8px;border:0;background:#1b4baa;color:#fff;font-weight:600}</style></head>
<body><main><p>Ti stiamo portando sulla pagina di pagamento sicura di Nexi…</p>
<form id="nexi" method="post" action="${esc(form.action)}">${inputs}<noscript><button type="submit">Continua al pagamento</button></noscript></form></main>
<script>document.getElementById('nexi').submit()</script></body></html>`;
  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
