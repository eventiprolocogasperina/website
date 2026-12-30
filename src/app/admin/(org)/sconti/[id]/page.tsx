import { Download, Pencil } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminPage } from '@/components/admin/shell/AdminPage';
import { DeleteDiscountButton } from '@/components/admin/discounts/DeleteDiscountButton';
import { ToggleDiscountButton } from '@/components/admin/discounts/ToggleDiscountButton';
import { discountValue, filtersQuery, UsageFiltersForm } from '@/components/admin/discounts/UsageFilters';
import { Badge, ButtonLink, Card, PageHeader, Stat, StatusBadge } from '@/components/ui';
import { CHANNEL_LABELS, type OrderChannelKey } from '@/lib/admin/order-filters';
import { formatDate, formatDateTime } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { can } from '@/server/auth/permissions';
import { editionOptions, getDiscountUsage, parseUsageFilters, USAGE_LIMIT, type UsageRow } from '@/server/domain/discounts/usage';
import { isDomainError } from '@/server/domain/errors';

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata = { title: 'Utilizzi del codice sconto' };

/** Un codice sconto: utilizzi in ordine di tempo, con occasione, cliente e ordine. */
export default async function DiscountUsagePage({ params, searchParams }: Props) {
  const denied = await pageDenied(['catalog.edit', 'orders.read']);
  if (denied) return denied;
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = (await getAdminCtx())!;
  const filters = parseUsageFilters(await searchParams);

  let detail;
  try {
    detail = await getDiscountUsage(ctx, id, filters);
  } catch (error) {
    if (isDomainError(error) && error.code === 'NOT_FOUND') notFound();
    throw error;
  }
  const editions = await editionOptions();
  const { discount: d, usages, byOccasion, truncated, canSeeCustomers } = detail;
  const counted = usages.filter((u) => u.counted);
  const others = usages.filter((u) => !u.counted);
  const canExport = can(ctx, 'reports.export') && can(ctx, 'orders.read');
  const validity =
    d.validFrom || d.validUntil ? `valido ${d.validFrom ? `dal ${formatDate(d.validFrom, 'short')} ` : ''}${d.validUntil ? `al ${formatDate(d.validUntil, 'short')}` : ''}` : 'sempre valido';

  return (
    <AdminPage>
      <PageHeader
        back={{ href: `/admin/sconti${filtersQuery(filters)}`, label: 'Sconti' }}
        title={<span className="font-mono">{d.code}</span>}
        badge={d.active ? <Badge tone="success">Attivo</Badge> : <Badge>Disattivato</Badge>}
        subtitle={
          <>
            −{discountValue(d)} · {d.editionSlug ? <Link href={`/admin/e/${d.editionSlug}/catalogo`} className="text-primary hover:underline">{d.editionTitle}</Link> : 'tutte le edizioni'} · {validity}
            {d.maxUses ? ` · massimo ${d.maxUses} utilizzi` : ''}
            {d.member && (
              <>
                {' · codice del socio '}
                {can(ctx, 'members.manage') ? <Link href="/admin/soci" className="text-primary hover:underline">{d.member.name}</Link> : d.member.name}
                {d.member.number ? ` (n. ${d.member.number})` : ''}
              </>
            )}
          </>
        }
        secondaryActions={
          <>
            {can(ctx, 'catalog.edit', d.editionSlug ? { edition: d.editionSlug } : {}) &&
              (d.deletable ? <DeleteDiscountButton id={d.id} code={d.code} redirectTo="/admin/sconti" /> : <ToggleDiscountButton id={d.id} code={d.code} active={d.active} />)}
            {d.editionSlug && can(ctx, 'catalog.edit', { edition: d.editionSlug }) && (
              <ButtonLink href={`/admin/e/${d.editionSlug}/catalogo?vista=sconti`} variant="secondary" icon={Pencil}>
                Modifica
              </ButtonLink>
            )}
            {canExport && (
              <ButtonLink href={`/admin/sconti/esporta${filtersQuery(filters, { codice: d.id })}`} variant="secondary" icon={Download}>
                Utilizzi CSV
              </ButtonLink>
            )}
          </>
        }
      />
      <UsageFiltersForm action={`/admin/sconti/${d.id}`} filters={filters} editions={editions} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Utilizzi" value={d.uses} help={d.legacyUses ? `più ${d.legacyUses} del sistema di prima` : d.notCounted ? `${d.notCounted} non pagati a parte` : undefined} />
        <Stat label="Sconti concessi" value={formatMoney(d.discountCents)} />
        <Stat label="Incasso con il codice" value={formatMoney(d.revenueCents)} help="già scontato" />
        <Stat label="Ultimo utilizzo" value={d.lastUsedAt ? formatDate(d.lastUsedAt, 'short') : 'Mai'} />
      </div>

      {byOccasion.length > 1 && (
        <Card title="Per occasione" description="Utilizzi pagati per edizione e data." flush className="mb-4">
          <ul className="divide-y divide-border">
            {byOccasion.map((o) => (
              <li key={`${o.editionSlug}|${o.sessionLabel}`} className="flex items-center justify-between gap-4 px-4 py-2">
                <span>
                  {o.editionTitle}
                  {o.sessionLabel && <span className="text-muted"> · {o.sessionLabel}</span>}
                </span>
                <span className="tabular-nums">
                  <span className="font-medium">{o.uses}</span> <span className="text-muted">· {formatMoney(o.discountCents)}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title="Utilizzi"
        description={
          truncated
            ? `Gli ultimi ${USAGE_LIMIT}: per vederli tutti usa i filtri o il CSV.`
            : !canSeeCustomers
              ? 'I nomi dei clienti li vede solo chi può leggere gli ordini.'
              : 'Ordini pagati con il codice, dal più recente.'
        }
        flush
        className="mb-4"
      >
        <UsageTable rows={counted} empty="Nessun ordine pagato con questo codice." />
      </Card>

      {others.length > 0 && (
        <Card title="Non conteggiati" description="Ordini con il codice che non sono stati pagati o sono stati rimborsati del tutto." flush>
          <UsageTable rows={others} empty="" />
        </Card>
      )}
    </AdminPage>
  );
}

function UsageTable({ rows, empty }: { rows: UsageRow[]; empty: string }) {
  if (!rows.length) return <p className="px-4 pb-4 text-body text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-body">
        <thead>
          <tr className="border-b border-border text-left text-label text-muted">
            <th scope="col" className="px-4 py-2 font-medium">Quando</th>
            <th scope="col" className="px-4 py-2 font-medium">Ordine</th>
            <th scope="col" className="px-4 py-2 font-medium">Occasione</th>
            <th scope="col" className="px-4 py-2 font-medium">Chi</th>
            <th scope="col" className="px-4 py-2 font-medium">Stato</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">Sconto</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">Totale</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((u) => (
            <tr key={u.orderId}>
              <td className="px-4 py-2 whitespace-nowrap tabular-nums">{formatDateTime(u.createdAt)}</td>
              <td className="px-4 py-2 font-mono">
                {u.canOpen ? (
                  <Link href={`/admin/ordini/${u.orderCode}`} className="text-primary hover:underline">
                    {u.orderCode}
                  </Link>
                ) : (
                  u.orderCode
                )}
              </td>
              <td className="px-4 py-2">
                {u.editionTitle}
                <div className="text-caption text-muted">
                  {[u.sessionLabel, CHANNEL_LABELS[u.channel as OrderChannelKey] ?? u.channel].filter(Boolean).join(' · ')}
                </div>
              </td>
              <td className="px-4 py-2">
                {u.customer ? (
                  <>
                    {u.customer.name || u.customer.email}
                    {u.customer.name && <div className="text-caption text-muted">{u.customer.email}</div>}
                  </>
                ) : (
                  <span className="text-muted">{u.channel === 'pos' ? 'In cassa' : '—'}</span>
                )}
                {u.operator && <div className="text-caption text-muted">battuto da {u.operator}</div>}
              </td>
              <td className="px-4 py-2">
                <StatusBadge status={u.status} />
              </td>
              <td className="px-4 py-2 text-right tabular-nums">−{formatMoney(u.discountCents)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatMoney(u.totalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
