import { NextResponse } from 'next/server';
import { getNews } from '@/server/admin/news';
import { getAdminCtx } from '@/server/auth/context';
import { log } from '@/server/log';

// GET /api/admin/novita — "Novità" della campanella (ultimi 7 giorni), filtrate sui permessi di chi chiede.
export async function GET() {
  const ctx = await getAdminCtx();
  if (!ctx) return NextResponse.json({ error: 'Accesso richiesto' }, { status: 401 });
  try {
    return NextResponse.json({ items: await getNews(ctx) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    log.error('Novità admin non caricate', { error });
    return NextResponse.json({ error: 'Novità non disponibili.' }, { status: 500 });
  }
}
