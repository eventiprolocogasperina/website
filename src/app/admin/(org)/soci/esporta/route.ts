import { authorize } from '@/server/auth/context';
import { exportRegisterCsv } from '@/server/domain/soci';

export const dynamic = 'force-dynamic';

/** Libro soci in CSV per Excel. Solo con members.manage; l'esportazione resta nel registro. */
export async function GET() {
  const { ctx, denied } = await authorize('members.manage');
  if (denied) return denied;
  const csv = await exportRegisterCsv(ctx);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="libro-soci-${day}.csv"`, 'Cache-Control': 'no-store' } });
}
