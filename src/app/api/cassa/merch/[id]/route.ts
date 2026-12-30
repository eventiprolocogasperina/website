import { NextResponse } from 'next/server';
import { collectMerchAtPos, deliverMerchAtPos } from '@/server/domain/merch/pos';
import { cassaAccess, errorResponse, noStore, readJson } from '../../_lib';

/** Su una prenotazione: `{ action: 'deliver' }` (consegnata) o `{ action: 'collect', ... }` (incasso sul turno). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { ctx, edition, denied } = await cassaAccess(request);
  if (denied) return denied;
  try {
    const orderId = (await params).id;
    const body = (await readJson(request)) as Record<string, unknown>;
    if (body.action === 'deliver') {
      await deliverMerchAtPos(ctx, edition, orderId);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    const result = await collectMerchAtPos(ctx, edition, { ...body, orderId } as never);
    return NextResponse.json(result, { status: result.duplicate ? 200 : 201, headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}
