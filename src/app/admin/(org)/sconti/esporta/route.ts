import { NextResponse } from 'next/server';
import { CHANNEL_LABELS, type OrderChannelKey } from '@/lib/admin/order-filters';
import { csvMoney, csvResponse, toCsv } from '@/lib/csv';
import { formatDateTime } from '@/lib/dates';
import { STATUS_META } from '@/components/ui/StatusBadge';
import { authorize } from '@/server/auth/context';
import { can } from '@/server/auth/permissions';
import { listUsages, parseUsageFilters } from '@/server/domain/discounts/usage';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statusLabel = (s: string) => (STATUS_META as Record<string, { label: string }>)[s]?.label ?? s;

/**
 * CSV degli utilizzi dei codici sconto (tutti, o di un codice con `codice=<id>`), con i filtri della
 * pagina. Contiene nomi ed email dei clienti: serve reports.export e orders.read.
 */
export async function GET(req: Request) {
  const { ctx, denied } = await authorize('reports.export');
  if (denied) return denied;
  if (!can(ctx, 'orders.read')) return NextResponse.json({ error: 'Non hai i permessi per questa operazione' }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const id = sp.get('codice');
  const discountId = id && UUID.test(id) ? id : null;
  const rows = await listUsages(ctx, discountId, parseUsageFilters(sp), 50_000);
  const body = toCsv(
    ['Codice sconto', 'Data', 'Ordine', 'Edizione', 'Data evento', 'Canale', 'Stato', 'Conteggiato', 'Cliente', 'Email', 'Telefono', 'Battuto da', 'Subtotale', 'Sconto', 'Totale'],
    rows.map((r) => [
      r.discountCode,
      formatDateTime(r.createdAt),
      r.orderCode,
      r.editionTitle,
      r.sessionLabel,
      CHANNEL_LABELS[r.channel as OrderChannelKey] ?? r.channel,
      statusLabel(r.status),
      r.counted,
      r.customer?.name,
      r.customer?.email,
      r.customer?.phone,
      r.operator,
      csvMoney(r.subtotalCents),
      csvMoney(r.discountCents),
      csvMoney(r.totalCents),
    ]),
  );
  const name = discountId && rows[0] ? rows[0].discountCode : 'tutti';
  return csvResponse(body, `utilizzi-sconti_${name}_${new Date().toISOString().slice(0, 10)}.csv`);
}
