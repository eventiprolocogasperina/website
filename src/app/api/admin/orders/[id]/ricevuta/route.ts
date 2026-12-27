import { NextResponse } from 'next/server';
import { getAdminCtx } from '@/server/auth/context';
import { toErrorBody } from '@/server/domain/errors';
import { receiptPdfForAdmin } from '@/server/domain/receipts';
import { log } from '@/server/log';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

/** "Scarica ricevuta" dal dettaglio ordine: orders.read sull'edizione dell'ordine. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminCtx();
  if (!ctx) return NextResponse.json({ code: 'UNAUTHORIZED', error: 'Accedi per continuare.' }, { status: 401, headers });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ code: 'NOT_FOUND', error: 'Ricevuta non trovata.' }, { status: 404, headers });
  try {
    const { pdf, fileName } = await receiptPdfForAdmin(ctx, id);
    return new Response(new Uint8Array(pdf), { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName}"` } });
  } catch (error) {
    const { status, body } = toErrorBody(error);
    if (status >= 500) log.error('Ricevuta del contributo non generata', { orderId: id, error });
    return NextResponse.json(body, { status, headers });
  }
}
