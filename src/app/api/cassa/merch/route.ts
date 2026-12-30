import { NextResponse } from 'next/server';
import { listPosPickups, reserveMerchAtPos } from '@/server/domain/merch/pos';
import { cassaAccess, errorResponse, noStore, readJson } from '../_lib';

export const dynamic = 'force-dynamic';

/** Merch "Da ritirare": prenotazioni aperte di ogni evento e fuori dagli eventi, per nome o codice (`?q=`). */
export async function GET(request: Request) {
  const { ctx, edition, denied } = await cassaAccess(request);
  if (denied) return denied;
  try {
    const q = new URL(request.url).searchParams.get('q') ?? '';
    return NextResponse.json({ orders: await listPosPickups(ctx, edition, q) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Prenota dalla cassa: pagata subito (vendita del turno) o al ritiro. I prezzi li decide il server. */
export async function POST(request: Request) {
  const { ctx, denied } = await cassaAccess(request);
  if (denied) return denied;
  try {
    return NextResponse.json(await reserveMerchAtPos(ctx, (await readJson(request)) as never), { status: 201, headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}
