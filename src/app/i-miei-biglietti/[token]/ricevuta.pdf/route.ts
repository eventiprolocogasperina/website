import { getOrderByToken } from '@/server/domain/checkout/my-tickets';
import { getReceiptView, receiptFileName, renderReceiptPdf } from '@/server/domain/receipts';

export const dynamic = 'force-dynamic';

/** Ricevuta del contributo in PDF, solo con il token dell'ordine e solo se l'ordine ne ha una. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const order = await getOrderByToken((await params).token);
  const view = order ? await getReceiptView(order.id) : null;
  if (!view) return new Response('Ricevuta non disponibile.', { status: 404 });
  if (!view.recipient) return new Response('Prima inserisci i dati del destinatario nella pagina dei tuoi biglietti.', { status: 409 });
  const pdf = await renderReceiptPdf(view);
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${receiptFileName(view)}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
