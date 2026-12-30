import { Download, FileText, NotebookText } from 'lucide-react';
import { notFound } from 'next/navigation';
import { AdminPage } from '@/components/admin/shell/AdminPage';
import { EditionsCard } from '@/components/admin/rendiconto/EditionsCard';
import { EntriesManager } from '@/components/admin/rendiconto/EntriesManager';
import { FundraisingCard } from '@/components/admin/rendiconto/FundraisingCard';
import { ModelTable } from '@/components/admin/rendiconto/ModelTable';
import { SettingsCard } from '@/components/admin/rendiconto/SettingsCard';
import { Badge, ButtonLink, Card, PageHeader, Stat, Tabs } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { modelTotals } from '@/lib/modello-d';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { can } from '@/server/auth/permissions';
import { editionOptions, getRendiconto, listEntries } from '@/server/domain/rendiconto';
import { fundraisingOf } from '@/server/domain/rendiconto/export';

export const metadata = { title: 'Rendiconto per cassa' };

const STATUS = { draft: { label: 'Bozza', tone: 'warning' }, approved: { label: 'Approvato', tone: 'success' }, imported: { label: 'Importato da Excel', tone: 'info' } } as const;

export default async function RendicontoYearPage({ params }: { params: Promise<{ anno: string }> }) {
  const denied = await pageDenied('rendiconto.manage');
  if (denied) return denied;
  const year = Number((await params).anno);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) notFound();
  const ctx = (await getAdminCtx())!;
  const [r, entries, editions] = await Promise.all([getRendiconto(ctx, year), listEntries(ctx, year), editionOptions(ctx)]);
  const t = modelTotals(r.values);
  const editable = r.status !== 'approved';
  const draft = r.status === 'draft';
  const file = `/admin/rendiconto/${year}/modello-d-${year}`;

  return (
    <AdminPage>
      <PageHeader
        title={`Rendiconto per cassa ${year}`}
        badge={<Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>}
        back={{ href: '/admin/rendiconto', label: 'Rendiconti' }}
        subtitle="Modello D. Tocca una voce per vedere le singole spese ed entrate che la formano o per aggiungerne. Il dettaglio resta fuori dal documento ufficiale."
        secondaryActions={
          <>
            <ButtonLink href={`${file}-con-note.pdf`} variant="secondary" icon={NotebookText} target="_blank">
              PDF con note
            </ButtonLink>
            <ButtonLink href={`${file}-con-note.xlsx`} variant="secondary" icon={Download}>
              Excel con note
            </ButtonLink>
            <ButtonLink href={`${file}.xlsx`} variant="secondary" icon={Download}>
              Excel ufficiale
            </ButtonLink>
          </>
        }
        primaryAction={
          <ButtonLink href={`${file}.pdf`} icon={FileText} target="_blank">
            PDF ufficiale
          </ButtonLink>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Entrate della gestione" value={formatMoney(t.totalInCents)} />
        <Stat label="Uscite della gestione" value={formatMoney(t.totalOutCents)} />
        <Stat label="Avanzo/disavanzo" value={formatMoney(t.overallCents)} />
        <Stat label="Quadratura" value={r.quadrature.differenceCents ? `Differenza ${formatMoney(r.quadrature.differenceCents)}` : 'OK'} />
      </div>
      {draft && r.unpaidCosts > 0 && (
        <p className="rounded-lg bg-warning-bg px-4 py-2 text-body text-warning">
          {r.unpaidCosts === 1 ? 'C’è 1 costo' : `Ci sono ${r.unpaidCosts} costi`} del {year} segnati “da pagare”: nel rendiconto per cassa entrano solo quando li segni pagati.
        </p>
      )}
      <Tabs
        aria-label="Parti del rendiconto"
        items={[
          {
            value: 'modello',
            label: 'Modello D',
            content: (
              <Card flush className="mt-4">
                <ModelTable year={year} values={r.values} computed={r.computed} overrides={r.overrides} previous={r.previous} sources={r.sources} editable={editable} draft={draft} entries={entries} editions={editions} />
              </Card>
            ),
          },
          { value: 'eventi', label: 'Eventi', count: r.editions.length, content: <div className="mt-4"><EditionsCard editions={r.editions} editable={editable} /></div> },
          { value: 'prima-nota', label: 'Prima nota', count: entries.filter((e) => !e.voidedAt).length, content: <div className="mt-4"><EntriesManager year={year} rows={entries} editable={draft} editions={editions} /></div> },
          { value: 'saldi', label: 'Saldi e firme', content: <div className="mt-4"><SettingsCard r={r} canReopen={can(ctx, 'users.manage')} /></div> },
          { value: 'raccolte', label: 'Raccolte fondi', content: <div className="mt-4"><FundraisingCard year={year} items={fundraisingOf(r)} editable={editable} /></div> },
        ]}
      />
    </AdminPage>
  );
}
