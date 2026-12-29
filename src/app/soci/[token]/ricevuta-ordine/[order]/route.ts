import { orderReceiptForMember } from '@/server/domain/soci/area';

export const dynamic = 'force-dynamic';

/** Ricevuta di un acquisto fatto con l'email del socio. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; order: string }> }) {
  const { token, order } = await params;
  const r = await orderReceiptForMember(token, order);
  if (!r) return new Response('Ricevuta non trovata.', { status: 404 });
  if ('redirect' in r) return new Response(null, { status: 303, headers: { Location: r.redirect, 'Referrer-Policy': 'no-referrer' } });
  return new Response(new Uint8Array(r.pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.fileName}"`, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
