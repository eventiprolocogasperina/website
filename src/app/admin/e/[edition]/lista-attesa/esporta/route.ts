import { csvResponse, toCsv } from '@/lib/csv';
import { listWaitlist, waitlistCsvRows } from '@/modules/waitlist/server';
import { authorize } from '@/server/auth/context';

export const dynamic = 'force-dynamic';

/** Lista d'attesa dell'edizione in CSV, in ordine d'iscrizione (tutti gli stati). */
export async function GET(_req: Request, { params }: { params: Promise<{ edition: string }> }) {
  const { edition } = await params;
  const { ctx, denied } = await authorize('orders.read', { edition });
  if (denied) return denied;
  const { header, rows } = waitlistCsvRows(await listWaitlist(ctx, edition));
  return csvResponse(toCsv(header, rows), `lista-attesa-${edition}.csv`);
}
