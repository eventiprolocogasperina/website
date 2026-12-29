import { boardFileForMember } from '@/server/domain/soci/area';

export const dynamic = 'force-dynamic';

/** Documento della bacheca (verbale, statuto, rendiconto): solo per soci ammessi. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; post: string }> }) {
  const { token, post } = await params;
  const f = await boardFileForMember(token, post);
  if (!f?.data) return new Response('Documento non trovato.', { status: 404 });
  const name = (f.name ?? 'documento').replace(/[^\w.\- ]+/g, '_');
  return new Response(new Uint8Array(f.data), {
    headers: { 'Content-Type': f.type ?? 'application/octet-stream', 'Content-Disposition': `inline; filename="${name}"`, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' },
  });
}
