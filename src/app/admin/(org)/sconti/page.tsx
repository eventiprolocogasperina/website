import { Download, History, Tag } from 'lucide-react';
import Link from 'next/link';
import { AdminPage } from '@/components/admin/shell/AdminPage';
import { discountValue, filtersQuery, UsageFiltersForm } from '@/components/admin/discounts/UsageFilters';
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Stat } from '@/components/ui';
import { formatDateTime } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { can } from '@/server/auth/permissions';
import { listDiscountsWithUsage, parseUsageFilters } from '@/server/domain/discounts/usage';

export const metadata = { title: 'Sconti' };

type Search = Record<string, string | string[] | undefined>;

/** Tutti i codici sconto con quante volte sono stati usati, quanto hanno scontato e l'ultimo utilizzo. */
export default async function DiscountsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const denied = await pageDenied(['catalog.edit', 'orders.read']);
  if (denied) return denied;
  const ctx = (await getAdminCtx())!;
  const filters = parseUsageFilters(await searchParams);
  const { discounts, totals, editions } = await listDiscountsWithUsage(ctx, filters);
  const canExport = can(ctx, 'reports.export') && can(ctx, 'orders.read');
  const q = filtersQuery(filters);

  return (
    <AdminPage>
      <PageHeader
        title="Sconti"
        count={discounts.length}
        subtitle="Quante volte è stato usato ogni codice, quanto ha scontato e quando. Si creano nel catalogo di ogni edizione."
        secondaryActions={
          <>
            <ButtonLink href="/admin/sconti/vecchi" variant="ghost" icon={History}>
              Codici di prima
            </ButtonLink>
            {canExport && (
              <ButtonLink href={`/admin/sconti/esporta${q}`} variant="secondary" icon={Download}>
                Utilizzi CSV
              </ButtonLink>
            )}
          </>
        }
      />
      <UsageFiltersForm action="/admin/sconti" filters={filters} editions={editions} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Utilizzi" value={totals.uses} help={totals.legacyUses ? `più ${totals.legacyUses} del sistema di prima` : 'ordini pagati con un codice'} />
        <Stat label="Sconti concessi" value={formatMoney(totals.discountCents)} />
        <Stat label="Incasso con sconto" value={formatMoney(totals.revenueCents)} help="già scontato" />
        <Stat label="Codici usati" value={`${totals.usedCodes} di ${discounts.length}`} />
      </div>

      <Card flush>
        {discounts.length === 0 ? (
          <EmptyState icon={Tag} title="Nessun codice sconto" description="I codici si creano dal catalogo di un'edizione, nella scheda Codici sconto." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-body">
              <thead>
                <tr className="border-b border-border text-left text-label text-muted">
                  <th scope="col" className="px-4 py-2 font-medium">Codice</th>
                  <th scope="col" className="px-4 py-2 font-medium">Edizione</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Sconto</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Utilizzi</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Scontato</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Incasso</th>
                  <th scope="col" className="px-4 py-2 font-medium">Ultimo utilizzo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {discounts.map((d) => (
                  <tr key={d.id} className={d.uses === 0 && d.legacyUses === 0 ? 'text-muted' : undefined}>
                    <td className="px-4 py-2">
                      <Link href={`/admin/sconti/${d.id}${q}`} className="font-mono font-medium text-primary hover:underline">
                        {d.code}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {!d.active && <Badge>Disattivato</Badge>}
                        {d.member && <Badge tone="info">Socio{d.member.number ? ` n. ${d.member.number}` : ''}: {d.member.name}</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-2">{d.editionTitle ?? <span className="text-muted">Tutte</span>}</td>
                    <td className="px-4 py-2 text-right tabular-nums">−{discountValue(d)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      <span className="font-medium text-fg">{d.uses}</span>
                      {d.maxUses ? <span className="text-muted"> / {d.maxUses}</span> : null}
                      {d.legacyUses > 0 && <div className="text-caption text-muted">+{d.legacyUses} di prima</div>}
                      {d.notCounted > 0 && <div className="text-caption text-muted">{d.notCounted} non pagati</div>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{d.discountCents ? formatMoney(d.discountCents) : '—'}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{d.revenueCents ? formatMoney(d.revenueCents) : '—'}</td>
                    <td className="px-4 py-2 whitespace-nowrap">{d.lastUsedAt ? formatDateTime(d.lastUsedAt) : <span className="text-muted">Mai</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-caption text-muted">
        Contano gli ordini pagati, anche se rimborsati in parte. Quelli in attesa, scaduti, annullati o rimborsati del tutto sono indicati come “non pagati”. Gli utilizzi “di prima”
        vengono dal sistema precedente, che salvava solo il numero.
      </p>
    </AdminPage>
  );
}
