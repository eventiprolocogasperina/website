import { NextResponse } from 'next/server';
import { authorize } from '@/server/auth/context';
import { rendicontoPdf, rendicontoXlsx } from '@/server/domain/rendiconto/export';

export const dynamic = 'force-dynamic';

/** /admin/rendiconto/<anno>/modello-d-<anno>.pdf oppure .xlsx. Solo titolare e amministratori. */
export async function GET(_req: Request, { params }: { params: Promise<{ anno: string; file: string }> }) {
  const { anno, file } = await params;
  const { ctx, denied } = await authorize('rendiconto.manage');
  if (denied) return denied;
  const year = Number(anno);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return NextResponse.json({ error: 'Anno non valido.' }, { status: 404 });
  const name = `modello-d-${year}`;
  const headers = { 'Cache-Control': 'no-store' };
  if (file === `${name}.pdf`) return new Response(new Uint8Array(await rendicontoPdf(ctx, year)), { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}.pdf"` } });
  if (file === `${name}.xlsx`)
    return new Response(new Uint8Array(await rendicontoXlsx(ctx, year)), {
      headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` },
    });
  return NextResponse.json({ error: 'File non trovato.' }, { status: 404 });
}
