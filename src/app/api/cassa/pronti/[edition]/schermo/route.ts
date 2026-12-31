import { NextResponse } from 'next/server';
import { z } from 'zod';
import { departmentSettings, editionBySlug } from '@/server/domain/cash/departments';
import { HeartbeatInput, recordHeartbeat, screensOff, validProntiKey, watchSilentScreens } from '@/server/domain/cash/screens';
import { errorResponse, noStore, readJson } from '../../../_lib';

export const dynamic = 'force-dynamic';

const Body = HeartbeatInput.omit({ kind: true }).extend({ key: z.string().max(64) });

/**
 * Segnale «sono vivo» del TV Pronti. La pagina è pubblica, quindi serve la chiave del link aperto
 * dall'admin: un cliente che guarda i numeri dal telefono non compare tra gli schermi.
 */
export async function POST(request: Request, { params }: { params: Promise<{ edition: string }> }) {
  try {
    const slug = (await params).edition;
    const body = Body.parse(await readJson(request));
    if (!/^[a-z0-9-]{1,80}$/.test(slug) || !validProntiKey(slug, body.key)) return NextResponse.json({ code: 'FORBIDDEN', error: 'Link del TV non valido.' }, { status: 403, headers: noStore });
    const e = await editionBySlug(slug);
    if (!e.enabledModules.includes('departments') || !departmentSettings(e.moduleSettings).readyScreen) return NextResponse.json({ code: 'NOT_FOUND', error: 'Non trovato' }, { status: 404, headers: noStore });
    // Edizione conclusa: lo schermo si scollega e non compare più nell'admin.
    if (screensOff(e.status)) return NextResponse.json({ reload: false, closed: true }, { headers: noStore });
    const result = await recordHeartbeat(e.id, { ...body, kind: 'pronti' });
    await watchSilentScreens(e.id, e.slug);
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}
