import { AdminPage } from '@/components/admin/shell/AdminPage';
import { MerchClient } from '@/components/admin/merch/MerchClient';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { can, canSomewhere } from '@/server/auth/permissions';
import { listEditions } from '@/server/domain/editions';
import { canSellMerch, getMerchOverview, listLinkableProducts, listMerchOrders, registersByEdition } from '@/server/domain/merch';

export const metadata = { title: 'Merchandising' };

/** Merchandising dell'associazione: catalogo, magazzino unico, prenotazioni a mano e vendite agli eventi in una scheda. */
export default async function MerchPage() {
  const ctx = await getAdminCtx();
  if (!ctx || !canSomewhere(ctx, 'inventory.read')) return pageDenied('inventory.read');
  const canWrite = can(ctx, 'inventory.write');
  const [overview, orders, editions, linkable] = await Promise.all([getMerchOverview(ctx), listMerchOrders(ctx), listEditions(), canWrite ? listLinkableProducts(ctx) : Promise.resolve([])]);
  const open = editions.filter((e) => !['archived', 'concluded'].includes(e.status) && can(ctx, 'catalog.edit', { edition: e.slug }));
  const registers = await registersByEdition(open.map((e) => e.slug));
  return (
    <AdminPage>
      <MerchClient
        overview={overview}
        orders={orders.map((o) => ({
          ...o,
          createdAt: o.createdAt.toISOString(),
          deliveredAt: o.deliveredAt?.toISOString() ?? null,
        }))}
        canWrite={canWrite}
        canSell={canSellMerch(ctx)}
        editions={open.map((e) => ({ slug: e.slug, title: e.title, registers: registers.get(e.slug) ?? [] }))}
        linkable={linkable}
      />
    </AdminPage>
  );
}
