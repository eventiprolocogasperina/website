import { authorize } from '@/server/auth/context';
import { feeReceiptForStaff } from '@/server/domain/soci';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ fee: string }> }) {
  const { ctx, denied } = await authorize('members.manage');
  if (denied) return denied;
  const r = await feeReceiptForStaff(ctx, (await params).fee).catch(() => null);
  if (!r) return new Response('Ricevuta non trovata.', { status: 404 });
  return new Response(new Uint8Array(r.pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.fileName}"`, 'Cache-Control': 'private, no-store' } });
}
