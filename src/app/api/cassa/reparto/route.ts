import { NextResponse } from 'next/server';
import { z } from 'zod';
import { departmentQueue, editionBySlug, setPrepStatus } from '@/server/domain/cash/departments';
import { screensOff } from '@/lib/cash/screens';
import { cassaAccess, errorResponse, noStore, readJson } from '../_lib';

export const dynamic = 'force-dynamic';

/** Comande di un reparto (schermo cucina, §12.2). */
export async function GET(request: Request) {
  const { ctx, edition, denied } = await cassaAccess(request);
  if (denied) return denied;
  try {
    const department = z.string().trim().min(1).max(80).parse(new URL(request.url).searchParams.get('reparto'));
    const e = await editionBySlug(edition);
    // Edizione conclusa: il tablet si scollega.
    if (screensOff(e.status)) return NextResponse.json({ tickets: [], closed: true }, { headers: noStore });
    const tickets = await departmentQueue(ctx, edition, department, new Date(), e);
    return NextResponse.json({ tickets }, { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Sposta un ordine: ricevuto → pronto (= chiamato sul TV) → consegnato. Di nuovo «pronto» = Richiama. */
export async function POST(request: Request) {
  const { ctx, denied } = await cassaAccess(request);
  if (denied) return denied;
  try {
    await setPrepStatus(ctx, (await readJson(request)) as never);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}
