import { AdminPage } from '@/components/admin/shell/AdminPage';
import { pageDenied } from '@/server/auth/guard';
import { currentSplash } from '@/server/domain/site/splash';
import { SchermataClient } from './SchermataClient';

export const metadata = { title: 'Schermata d’apertura' };

export default async function Page() {
  const denied = await pageDenied('content.edit');
  if (denied) return denied;
  return (
    <AdminPage>
      <SchermataClient initial={await currentSplash()} />
    </AdminPage>
  );
}
