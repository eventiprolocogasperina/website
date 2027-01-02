import { AdminPage } from '@/components/admin/shell/AdminPage';
import { pageDenied } from '@/server/auth/guard';
import { getAdminCtx } from '@/server/auth/context';
import { inlinePhotoReport } from '@/server/domain/maintenance/inline-photos';
import { boostUntil } from '@/server/public/boost';
import { MaintenanceClient } from './MaintenanceClient';

export const metadata = { title: 'Manutenzione' };
// Le Server Action di questa pagina spostano le foto a lotti da ~40 secondi.
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/** Sistema → Manutenzione: modalità boost, aggiornamento del sito pubblico, foto nel database da spostare su Cloudinary. */
export default async function MaintenancePage() {
  const denied = await pageDenied('settings.manage');
  if (denied) return denied;
  const ctx = (await getAdminCtx())!;
  const [report, boost] = await Promise.all([inlinePhotoReport(ctx), boostUntil()]);
  return (
    <AdminPage>
      <MaintenanceClient initial={report} boostUntil={boost} />
    </AdminPage>
  );
}
