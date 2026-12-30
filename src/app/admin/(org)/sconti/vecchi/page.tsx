import { pageDenied } from '@/server/auth/guard';
import LegacyPage from '@/components/admin/legacy/DiscountsPage';

export const metadata = { title: 'Sconti del sistema di prima' };

/** I codici della vecchia tabella `discounts` (Assaggia e Passeggia), finché il prompt 19 non la toglie. */
export default async function Page() {
  const denied = await pageDenied('catalog.edit');
  if (denied) return denied;
  return <LegacyPage />;
}
