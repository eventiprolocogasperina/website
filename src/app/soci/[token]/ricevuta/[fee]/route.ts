import { feeReceiptForMember } from '@/server/domain/soci';

export const dynamic = 'force-dynamic';

/** Ricevuta della quota, dal link personale del socio. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; fee: string }> }) {
  const { token, fee } = await params;
  const r = await feeReceiptForMember(token, fee);
  if (!r) return new Response('Ricevuta non trovata.', { status: 404 });
  return new Response(new Uint8Array(r.pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.fileName}"`, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
