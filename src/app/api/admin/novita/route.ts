import { NextResponse } from 'next/server';
import { getNews } from '@/server/admin/news';
import { getAdminCtx } from '@/server/auth/context';
import { log } from '@/server/log';
import { boostOn } from '@/server/public/boost';

// GET /api/admin/novita — "Novità" della campanella (ultimi 7 giorni), filtrate sui permessi di chi chiede.
// `boost` dice alla campanella ogni quanto ricaricarle (vedi server/public/boost).
export async function GET() {
  const ctx = await getAdminCtx();
  if (!ctx) return NextResponse.json({ error: 'Accesso richiesto' }, { status: 401 });
  try {
    const [items, boost] = await Promise.all([getNews(ctx), boostOn()]);
    return NextResponse.json({ items, boost }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    log.error('Novità admin non caricate', { error });
    return NextResponse.json({ error: 'Novità non disponibili.' }, { status: 500 });
  }
}
