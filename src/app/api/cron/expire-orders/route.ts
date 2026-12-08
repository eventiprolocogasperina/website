import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { systemCtx } from '@/server/auth/context-shared';
import { toErrorBody } from '@/server/domain/errors';
import { moveInlinePhotosWhenIdle } from '@/server/domain/maintenance/inline-photos';
import { expirePendingOrders } from '@/server/domain/orders';
import { log } from '@/server/log';

// Vercel Cron (vercel.json) chiama questo indirizzo ogni notte alle 4:00 UTC con "Authorization: Bearer CRON_SECRET".
export const dynamic = 'force-dynamic';
// Dopo la scadenza degli ordini sposta anche le foto base64 rimaste nel database (vedi sotto).
export const maxDuration = 300;

function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request.headers.get('authorization'))) return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  try {
    const result = await expirePendingOrders(systemCtx('scadenza ordini'));
    // Foto base64 nel database → Cloudinary, a lotti, di notte e solo a casse chiuse. Un errore qui non
    // deve far fallire la scadenza degli ordini: si riprova la notte dopo.
    let photos: unknown = null;
    try {
      photos = await moveInlinePhotosWhenIdle(systemCtx('foto su Cloudinary'), 200_000);
    } catch (error) {
      log.warn('Spostamento notturno delle foto non riuscito', { error });
      photos = { error: true };
    }
    return NextResponse.json({ ...result, photos });
  } catch (error) {
    log.error('Scadenza degli ordini non riuscita', { error });
    const { status, body } = toErrorBody(error);
    return NextResponse.json(body, { status });
  }
}
