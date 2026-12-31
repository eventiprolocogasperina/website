import { getPosCatalog } from '@/server/domain/cash/catalog';
import { departmentQueue, departmentVersion, editionBySlug, editionStatus } from '@/server/domain/cash/departments';
import { screensOff } from '@/lib/cash/screens';
import { reloadRequested, watchSilentScreens } from '@/server/domain/cash/screens';
import { log } from '@/server/log';
import { cassaAccess, catalogFor, wrongRegister } from '../_lib';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TICK_MS = 2500;
/** Ogni flusso dura meno del limite di una funzione Vercel: EventSource si ricollega da solo. */
const LIFETIME_MS = 50_000;
/** La cassa guarda se l'admin ha chiesto «Ricarica» ogni 30 secondi, non a ogni giro. */
const CASSA_RELOAD_EVERY = 12;
/** Ogni 30 secondi si guarda se l'edizione è stata dichiarata conclusa. */
const STATUS_EVERY = 12;

/**
 * Aggiornamenti in tempo reale per la cassa (§12.1 punto 4) e lo schermo reparto (§12.2), con SSE.
 * A differenza di /api/cashier/realtime (memoria del singolo server) legge il database a ogni giro,
 * così funziona anche con più istanze: tutti i telefoni vedono gli esauriti degli altri.
 *   ?cassa=<id>      → evento `catalog` quando cambiano scorte o prezzi
 *   ?reparto=<nome>  → evento `tickets` quando cambiano le comande del reparto
 *   &schermo=<id>    → evento `reload` quando l'admin chiede di ricaricare lo schermo (Cassa › Schermi)
 * Edizione conclusa → evento `closed` e fine del flusso: lo schermo si scollega e non si ricollega.
 * Per il reparto ogni giro legge solo un'«impronta» di una riga; la lista intera solo se è cambiata
 * (traffico verso Neon: prima rileggeva tutta la serata ogni 2,5 secondi).
 */
export async function GET(request: Request) {
  const { ctx, edition, denied } = await cassaAccess(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const registerId = url.searchParams.get('cassa');
  const department = url.searchParams.get('reparto');
  const rawScreen = url.searchParams.get('schermo');
  const screenId = rawScreen && /^[0-9a-f-]{36}$/i.test(rawScreen) ? rawScreen : null;
  if (!registerId && !department) return new Response('Parametro mancante', { status: 400 });
  const other = registerId ? wrongRegister(ctx, registerId) : null;
  if (other) return other;

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  let last = '';
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      const started = Date.now();
      let busy = false;
      let ticks = 0;
      let lastVersion = '';
      let reloadSent = false;
      const ed = department ? await editionBySlug(edition) : null;
      const tick = async () => {
        if (busy) return;
        busy = true;
        try {
          ticks++;
          if (ticks % STATUS_EVERY === 1) {
            const status = ticks === 1 && ed ? ed.status : await editionStatus(edition);
            if (screensOff(status)) {
              send('closed', {});
              close();
              return;
            }
          }
          if (registerId) {
            const catalog = catalogFor(ctx, edition, await getPosCatalog(registerId));
            if (catalog.edition.slug !== edition) throw new Error('cassa di un’altra edizione');
            if (catalog.version !== last) send('catalog', catalog);
            last = catalog.version;
            if (screenId && !reloadSent && ticks % CASSA_RELOAD_EVERY === 1 && (await reloadRequested(screenId))) {
              send('reload', {});
              reloadSent = true;
            }
          } else {
            const v = await departmentVersion(ed!.id, department!, screenId);
            if (v.reload && !reloadSent) {
              send('reload', {});
              reloadSent = true;
            }
            if (v.version !== lastVersion) {
              const tickets = await departmentQueue(ctx, edition, department!, new Date(), ed!);
              const json = JSON.stringify(tickets);
              if (json !== last) send('tickets', tickets);
              last = json;
              lastVersion = v.version;
            }
            if (ticks % 24 === 1) await watchSilentScreens(ed!.id, ed!.slug);
          }
          if (Date.now() - started > LIFETIME_MS) close();
          else controller.enqueue(encoder.encode(': ping\n\n'));
        } catch (error) {
          log.warn('Flusso della cassa interrotto', { error });
          close();
        } finally {
          busy = false;
        }
      };
      const close = () => {
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // già chiuso
        }
      };
      controller.enqueue(encoder.encode('retry: 2000\n\n'));
      await tick();
      timer = setInterval(tick, TICK_MS);
      request.signal.addEventListener('abort', close);
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' },
  });
}
