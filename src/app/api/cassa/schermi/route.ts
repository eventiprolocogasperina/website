import { NextResponse } from 'next/server';
import { editionBySlug } from '@/server/domain/cash/departments';
import { HeartbeatInput, recordHeartbeat, screensOff, watchSilentScreens } from '@/server/domain/cash/screens';
import { DomainError } from '@/server/domain/errors';
import { cassaAccess, errorResponse, noStore, readJson } from '../_lib';

export const dynamic = 'force-dynamic';

/**
 * Segnale «sono vivo» della cassa e del tablet del reparto (§12.2), ogni 5 minuti. Risponde se
 * l'admin ha chiesto di ricaricare lo schermo. Il TV Pronti usa /api/cassa/pronti/<edizione>/schermo.
 */
export async function POST(request: Request) {
  const { edition, denied } = await cassaAccess(request);
  if (denied) return denied;
  try {
    const input = HeartbeatInput.parse(await readJson(request));
    if (input.kind === 'pronti') throw new DomainError('VALIDATION', { message: 'Il TV usa il suo indirizzo.' });
    const e = await editionBySlug(edition);
    // Edizione conclusa: lo schermo si scollega e non compare più nell'admin.
    if (screensOff(e.status)) return NextResponse.json({ reload: false, closed: true }, { headers: noStore });
    const result = await recordHeartbeat(e.id, input);
    await watchSilentScreens(e.id, e.slug);
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}
