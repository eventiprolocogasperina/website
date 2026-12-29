import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getAdminCtx } from '@/server/auth/context';
import { isDomainError } from '@/server/domain/errors';
import { MAX_FILE_BYTES, saveBoardPost } from '@/server/domain/soci/board';
import { log } from '@/server/log';

export const dynamic = 'force-dynamic';

/** Salva un elemento della bacheca soci con l'eventuale documento (multipart: `meta` JSON + `file`). */
export async function POST(request: Request) {
  const ctx = await getAdminCtx();
  if (!ctx) return NextResponse.json({ error: 'Accedi per continuare.' }, { status: 401 });
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: 'Richiesta non valida.' }, { status: 400 });
  const file = form.get('file');
  if (file instanceof File && file.size > MAX_FILE_BYTES) return NextResponse.json({ error: 'Il file supera 4 MB.' }, { status: 400 });
  try {
    const meta = JSON.parse(String(form.get('meta') ?? '{}'));
    const r = await saveBoardPost(ctx, meta, file instanceof File && file.size > 0 ? { name: file.name, type: file.type, data: Buffer.from(await file.arrayBuffer()) } : null, form.get('removeFile') === '1');
    revalidatePath('/admin/soci');
    return NextResponse.json(r, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (isDomainError(error)) return NextResponse.json({ error: error.message }, { status: error.code === 'FORBIDDEN' ? 403 : 400 });
    if (error && typeof error === 'object' && 'issues' in error) return NextResponse.json({ error: (error as { issues: Array<{ message: string }> }).issues[0]?.message ?? 'Dati non validi.' }, { status: 400 });
    log.error('Bacheca soci non salvata', { error });
    return NextResponse.json({ error: 'Salvataggio non riuscito. Riprova.' }, { status: 500 });
  }
}
