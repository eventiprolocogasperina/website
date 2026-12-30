import { NextResponse } from 'next/server';
import type { Ctx } from '@/server/auth/context-shared';
import * as actions from '@/server/telegram-app/actions';
import { tgRoute } from '@/server/telegram-app/context';
import { loadOptions, loadToday, loadTodo, search } from '@/server/telegram-app/data';

/*
 * API della Mini App Telegram (/tg). Ogni chiamata è autenticata con initData firmato da Telegram
 * (src/server/telegram-app/context.ts); i permessi sono quelli dell'utente dell'admin collegato.
 */

export const dynamic = 'force-dynamic';
// Le foto e le note a voce possono richiedere qualche secondo per Cloudinary e Gemini.
export const maxDuration = 60;

type Params = { params: Promise<{ azione: string }> };

const READS: Record<string, (ctx: Ctx, url: URL) => Promise<unknown>> = {
  oggi: (ctx) => loadToday(ctx),
  'da-fare': (ctx) => loadTodo(ctx),
  cerca: (ctx, url) => search(ctx, url.searchParams.get('q') ?? ''),
  opzioni: (ctx) => loadOptions(ctx),
};

const JSON_WRITES: Record<string, (ctx: Ctx, body: unknown) => Promise<unknown>> = {
  ammetti: actions.admit,
  quota: actions.recordCashFee,
  posti: actions.changeSeats,
  rimanda: actions.resend,
  'sconto-anteprima': (ctx, body) => actions.previewDiscount(ctx, body),
  sconto: actions.createDiscount,
  avviso: actions.publishNotice,
  nota: actions.addNote,
  ordine: actions.createOrderFromApp,
};

const FORM_WRITES: Record<string, (ctx: Ctx, form: FormData) => Promise<unknown>> = {
  notizia: actions.createNews,
  spesa: actions.createExpense,
  foto: actions.addPhotos,
  trascrivi: actions.transcribe,
};

/** Scritture che non cambiano il sito pubblico: niente cache da svuotare. */
const NO_PUBLIC_CHANGE = new Set(['sconto-anteprima', 'trascrivi', 'nota', 'rimanda', 'quota', 'ammetti', 'spesa']);

const notFound = () => NextResponse.json({ error: 'Operazione sconosciuta.' }, { status: 404 });

export async function GET(request: Request, { params }: Params) {
  const read = READS[(await params).azione];
  if (!read) return notFound();
  return tgRoute(request, (ctx) => read(ctx, new URL(request.url)));
}

export async function POST(request: Request, { params }: Params) {
  const name = (await params).azione;
  const json = JSON_WRITES[name];
  const form = FORM_WRITES[name];
  if (!json && !form) return notFound();
  const write = !NO_PUBLIC_CHANGE.has(name);
  if (json) {
    const body = await request.json().catch(() => null);
    return tgRoute(request, (ctx) => json(ctx, body), { write });
  }
  const data = await request.formData().catch(() => null);
  if (!data) return NextResponse.json({ error: 'Dati mancanti.' }, { status: 400 });
  return tgRoute(request, (ctx) => form!(ctx, data), { write });
}
