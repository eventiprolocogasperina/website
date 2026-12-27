import { NextResponse } from 'next/server';
import { isRateLimited, recordFailure } from '@/server/auth/rateLimit';
import { issueReceipt } from '@/server/domain/receipts';
import { cassaAccess, errorResponse, noStore, readJson } from '../../../_lib';

/**
 * "Ricevuta" dopo un contributo: il cliente detta i dati del destinatario (nome, cognome, codice fiscale,
 * email, oppure quelli dell'ente), che restano solo sulla ricevuta, e il PDF parte per email.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { ctx, denied } = await cassaAccess(request);
  if (denied) return denied;
  const key = `receipt:${ctx.device?.id ?? ctx.user?.id ?? 'admin'}`;
  if (isRateLimited(key, 60)) return NextResponse.json({ code: 'RATE_LIMITED', error: 'Troppe ricevute in poco tempo. Aspetta qualche minuto.' }, { status: 429 });
  recordFailure(key);
  try {
    const body = (await readJson(request)) as { recipient?: unknown };
    return NextResponse.json(await issueReceipt(ctx, { orderId: (await params).id, recipient: body?.recipient, send: true }), { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}
