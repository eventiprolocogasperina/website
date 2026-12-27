import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isRateLimited, recordFailure } from '@/server/auth/rateLimit';
import { sendReceipt } from '@/server/domain/receipts';
import { cassaAccess, errorResponse, noStore, readJson } from '../../../_lib';

/** "Ricevuta via email" dopo un contributo: il cliente detta l'indirizzo, che non viene salvato. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { ctx, denied } = await cassaAccess(request);
  if (denied) return denied;
  const key = `receipt:${ctx.device?.id ?? ctx.user?.id ?? 'admin'}`;
  if (isRateLimited(key, 60)) return NextResponse.json({ code: 'RATE_LIMITED', error: 'Troppe ricevute in poco tempo. Aspetta qualche minuto.' }, { status: 429 });
  recordFailure(key);
  try {
    const body = z.object({ email: z.string() }).parse(await readJson(request));
    return NextResponse.json(await sendReceipt(ctx, { orderId: (await params).id, email: body.email }), { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}
