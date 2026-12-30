"use client";

import { Plus, Shirt } from "lucide-react";
import { useState } from "react";
import { Button, EmptyState, PageHeader, Stat, Tabs } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import type { LinkableProduct, MerchOverview } from "@/server/domain/merch";
import { MerchEventsTab } from "./MerchEventsTab";
import { MerchItemSheet } from "./MerchItemSheet";
import { MerchItemsTable } from "./MerchItemsTable";
import { MerchOrderSheet } from "./MerchOrderSheet";
import { MerchOrdersTab, type MerchOrderView } from "./MerchOrdersTab";

export type EditionOption = { slug: string; title: string };

type Props = {
  overview: MerchOverview;
  orders: MerchOrderView[];
  canWrite: boolean;
  canSell: boolean;
  editions: EditionOption[];
  linkable: LinkableProduct[];
};

/** Scheda unica del merchandising: numeri chiave, articoli con il magazzino, prenotazioni a mano e vendite agli eventi. */
export function MerchClient({
  overview,
  orders,
  canWrite,
  canSell,
  editions,
  linkable,
}: Props) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [newOrder, setNewOrder] = useState(false);
  const [tab, setTab] = useState("items");
  const { items, totals } = overview;
  const open = orders.filter(
    (o) =>
      ["pending", "paid", "partially_refunded"].includes(o.status) &&
      (!o.deliveredAt || o.status === "pending"),
  );
  const editingItem =
    editing && editing !== "new" ? items.find((i) => i.id === editing) : null;
  const sellable = items.filter(
    (i) => i.active && i.variants.some((v) => v.active),
  );

  return (
    <>
      <PageHeader
        title="Merchandising"
        count={items.length}
        subtitle="T-shirt e gadget della Pro Loco: un solo magazzino, le prenotazioni fatte a mano e quello che si vende agli eventi, tutto sommato qui."
        primaryAction={
          canSell && sellable.length ? (
            <Button icon={Plus} onClick={() => setNewOrder(true)}>
              Nuova prenotazione
            </Button>
          ) : undefined
        }
        secondaryActions={
          canWrite ? (
            <Button
              variant="secondary"
              icon={Shirt}
              onClick={() => setEditing("new")}
            >
              Nuovo articolo
            </Button>
          ) : undefined
        }
      />
      {items.length === 0 ? (
        <EmptyState
          icon={Shirt}
          title="Nessun articolo"
          description="Aggiungi le magliette e gli altri gadget con le taglie, poi carica i pezzi che avete: da lì registri prenotazioni e vendite e li porti agli eventi."
          action={
            canWrite ? (
              <Button onClick={() => setEditing("new")}>
                Aggiungi il primo articolo
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="In magazzino"
              value={totals.inStock}
              help="Pezzi fisicamente in sede"
            />
            <Stat
              label="Da consegnare"
              value={totals.toDeliver}
              help={`${open.length} prenotazioni aperte`}
            />
            <Stat
              label="Venduti"
              value={totals.sold}
              help="A mano e agli eventi"
            />
            <Stat
              label="Incassato"
              value={formatMoney(totals.revenueCents)}
              help={
                totals.toCollectCents
                  ? `Da incassare ${formatMoney(totals.toCollectCents)}`
                  : "Niente da incassare"
              }
            />
          </div>
          <Tabs
            aria-label="Sezioni del merchandising"
            value={tab}
            onValueChange={setTab}
            items={[
              {
                value: "items",
                label: "Articoli e magazzino",
                count: items.length,
                content: <MerchItemsTable items={items} onOpen={setEditing} />,
              },
              {
                value: "orders",
                label: "Prenotazioni e vendite",
                count: open.length,
                content: <MerchOrdersTab orders={orders} canSell={canSell} />,
              },
              {
                value: "events",
                label: "Agli eventi",
                content: (
                  <MerchEventsTab
                    overview={overview}
                    editions={editions}
                    linkable={linkable}
                    canWrite={canWrite}
                  />
                ),
              },
            ]}
          />
        </div>
      )}
      {editing && (
        <MerchItemSheet
          key={editing}
          item={editing === "new" ? null : (editingItem ?? null)}
          canWrite={canWrite}
          onClose={() => setEditing(null)}
        />
      )}
      {newOrder && (
        <MerchOrderSheet
          items={sellable}
          onClose={() => setNewOrder(false)}
          onDone={() => setTab("orders")}
        />
      )}
    </>
  );
}
