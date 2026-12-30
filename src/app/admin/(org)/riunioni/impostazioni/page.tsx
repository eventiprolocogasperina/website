import { AdminPage } from '@/components/admin/shell/AdminPage';
import { PageHeader } from '@/components/ui';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { DEFAULT_TEMPLATE, getRiunioniSettings } from '@/server/domain/riunioni';
import { SettingsForm } from './SettingsForm';

export const metadata = { title: 'Modello di verbale' };

export default async function Page() {
  const denied = await pageDenied('members.manage');
  if (denied) return denied;
  const s = await getRiunioniSettings((await getAdminCtx())!);
  return (
    <AdminPage className="max-w-3xl">
      <PageHeader back={{ href: '/admin/riunioni', label: 'Riunioni' }} title="Modello di verbale e mandato" subtitle="Il modello che Claude segue per le bozze e la data dell’elezione del Consiglio, per calcolare la scadenza del mandato." />
      <SettingsForm template={s.template} isDefault={s.templateIsDefault} defaultTemplate={DEFAULT_TEMPLATE} boardElectedOn={s.boardElectedOn ?? ''} />
    </AdminPage>
  );
}
