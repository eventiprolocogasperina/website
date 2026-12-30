import { delegaForMember } from '@/server/domain/soci/area';

export const dynamic = 'force-dynamic';

/** Modulo di delega per l'assemblea, precompilato con i dati del socio (link personale). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; post: string }> }) {
  const { token, post } = await params;
  const r = await delegaForMember(token, post);
  if (!r) return new Response('Modulo non disponibile.', { status: 404 });
  return new Response(new Uint8Array(r.pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.fileName}"`, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
