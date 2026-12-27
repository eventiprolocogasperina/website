import { FileSpreadsheet } from 'lucide-react';
import Link from 'next/link';
import { AdminPage } from '@/components/admin/shell/AdminPage';
import { ImportCard } from '@/components/admin/rendiconto/ImportCard';
import { Badge, Card, PageHeader } from '@/components/ui';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { listYears } from '@/server/domain/rendiconto';

export const metadata = { title: 'Rendiconto per cassa' };

const STATUS = { draft: { label: 'Bozza', tone: 'warning' }, approved: { label: 'Approvato', tone: 'success' }, imported: { label: 'Importato da Excel', tone: 'info' } } as const;

/** Rendiconti per cassa (Modello D) per anno, e importazione di uno già compilato. */
export default async function RendicontoListPage() {
  const denied = await pageDenied('rendiconto.manage');
  if (denied) return denied;
  const years = await listYears((await getAdminCtx())!);
  return (
    <AdminPage>
      <PageHeader title="Rendiconto per cassa" subtitle="Modello D del Terzo settore (DM 5 marzo 2020): si compila da biglietti, cassa, costi e prima nota. Uno per anno solare." />
      <Card flush>
        <ul className="divide-y divide-border">
          {years.map((y) => (
            <li key={y.year}>
              <Link href={`/admin/rendiconto/${y.year}`} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-surface-sunken">
                <span className="flex items-center gap-3 font-medium text-fg">
                  <FileSpreadsheet size={18} className="text-muted" />
                  Rendiconto {y.year}
                </span>
                <Badge tone={STATUS[y.status].tone}>{STATUS[y.status].label}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <ImportCard />
    </AdminPage>
  );
}
