import { NextResponse } from 'next/server';
import { authorize } from '@/server/auth/context';
import { editionBySlug } from '@/server/domain/cash/departments';
import { screenAction, screensOverview, watchSilentScreens } from '@/server/domain/cash/screens';
import { toErrorBody } from '@/server/domain/errors';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

function fail(error: unknown) {
  const { status, body } = toErrorBody(error);
  return NextResponse.json(body, { status, headers: noStore });
}

/** Avanzamento della coda e stato degli schermi (Admin › Cassa › Schermi). */
export async function GET(_request: Request, { params }: { params: Promise<{ edition: string }> }) {
  const slug = (await params).edition;
  const { ctx, denied } = await authorize('catalog.edit', { edition: slug });
  if (denied) return denied;
  try {
    const e = await editionBySlug(slug);
    // Chi guarda la pagina fa anche da «sentinella»: un TV spento si nota anche se nessun altro schermo scrive.
    await watchSilentScreens(e.id, e.slug);
    return NextResponse.json(await screensOverview(ctx, slug), { headers: noStore });
  } catch (error) {
    return fail(error);
  }
}

/** «Ricarica» o «Dimentica» uno schermo. */
export async function POST(request: Request, { params }: { params: Promise<{ edition: string }> }) {
  const slug = (await params).edition;
  const { ctx, denied } = await authorize('catalog.edit', { edition: slug });
  if (denied) return denied;
  try {
    await screenAction(ctx, slug, await request.json().catch(() => ({})));
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    return fail(error);
  }
}
