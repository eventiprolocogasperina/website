import { authorize } from '@/server/auth/context';
import { boardFileForStaff } from '@/server/domain/soci/board';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ post: string }> }) {
  const { ctx, denied } = await authorize('members.manage');
  if (denied) return denied;
  const f = await boardFileForStaff(ctx, (await params).post).catch(() => null);
  if (!f?.data) return new Response('Documento non trovato.', { status: 404 });
  const name = (f.name ?? 'documento').replace(/[^\w.\- ]+/g, '_');
  return new Response(new Uint8Array(f.data), { headers: { 'Content-Type': f.type ?? 'application/octet-stream', 'Content-Disposition': `inline; filename="${name}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
