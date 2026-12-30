"use client";

import { CalendarPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  bringMerchToEditionAction,
  linkProductToMerchAction,
} from "@/app/admin/(org)/merchandising/actions";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Select,
  toast,
} from "@/components/ui";
import { MERCH_CHANNEL_LABELS } from "@/lib/merch";
import { formatMoney } from "@/lib/money";
import type { LinkableProduct, MerchOverview } from "@/server/domain/merch";
import type { EditionOption } from "./MerchClient";

/** Vendite per evento e canale, "Porta a un evento" e collegamento dei prodotti merch già creati negli eventi. */
export function MerchEventsTab({
  overview,
  editions,
  linkable,
  canWrite,
}: {
  overview: MerchOverview;
  editions: EditionOption[];
  linkable: LinkableProduct[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [bringing, setBringing] = useState(false);
  const names = new Map(overview.items.map((i) => [i.id, i.name]));
  const variantLabel = new Map(
    overview.items.flatMap((i) =>
      i.variants.map(
        (v) => [v.id, v.label ? `${i.name} · ${v.label}` : i.name] as const,
      ),
    ),
  );

  // Per evento e canale, sommando le varianti dello stesso articolo.
  const groups = new Map<
    string,
    {
      edition: string;
      channel: string;
      items: Map<string, { qty: number; cents: number }>;
    }
  >();
  for (const b of overview.breakdown) {
    const key = `${b.editionSlug}|${b.channel}`;
    const g = groups.get(key) ?? {
      edition: b.editionTitle,
      channel: MERCH_CHANNEL_LABELS[b.channel],
      items: new Map(),
    };
    const it = g.items.get(b.itemId) ?? { qty: 0, cents: 0 };
    it.qty += b.quantity;
    it.cents += b.cents;
    g.items.set(b.itemId, it);
    groups.set(key, g);
  }

  async function link(productId: string, variantId: string) {
    const res = await linkProductToMerchAction(
      productId,
      variantId === "none" ? null : variantId,
    );
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      variantId === "none"
        ? "Prodotto scollegato"
        : "Prodotto collegato: ora conta nella scheda",
    );
    router.refresh();
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      <Card
        title="Vendite per evento e canale"
        description="Pezzi venduti e incassati: a mano, in cassa e online. Contano i prodotti degli eventi collegati a un articolo."
        actions={
          canWrite && editions.length ? (
            <Button
              size="sm"
              variant="secondary"
              icon={CalendarPlus}
              onClick={() => setBringing(true)}
            >
              Porta a un evento
            </Button>
          ) : undefined
        }
        flush
      >
        {groups.size === 0 ? (
          <EmptyState
            icon={CalendarPlus}
            title="Ancora nessuna vendita"
            description="Porta un articolo a un evento: compare nel catalogo dell’edizione e in cassa, e ogni vendita scala il magazzino."
          />
        ) : (
          <table className="w-full text-body">
            <thead className="text-left text-label text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Dove</th>
                <th className="px-4 py-2 font-medium">Articolo</th>
                <th className="px-4 py-2 text-right font-medium">Pezzi</th>
                <th className="px-4 py-2 text-right font-medium">Incasso</th>
              </tr>
            </thead>
            <tbody>
              {[...groups.values()].flatMap((g) =>
                [...g.items.entries()].map(([itemId, v], i) => (
                  <tr
                    key={`${g.edition}|${g.channel}|${itemId}`}
                    className="border-t border-border"
                  >
                    <td className="px-4 py-2">
                      {i === 0 && <span className="text-fg">{g.edition}</span>}
                      {i === 0 && (
                        <span className="block text-label text-muted">
                          {g.channel}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2">{names.get(itemId) ?? "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {v.qty}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMoney(v.cents)}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        )}
      </Card>
      {canWrite && linkable.length > 0 && (
        <Card
          title="Prodotti merch degli eventi"
          description="Prodotti di tipo Merchandising creati nei cataloghi delle edizioni. Collegali a una variante perché le loro vendite contino qui e scalino il magazzino."
          flush
        >
          <ul className="divide-y divide-border">
            {linkable.map((p) => (
              <li
                key={p.id}
                className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <span className="text-fg">{p.name}</span>
                  <span className="block text-label text-muted">
                    {p.editionTitle} · {p.sold} venduti
                  </span>
                </div>
                <Select
                  value={p.merchVariantId ?? "none"}
                  onValueChange={(v) => void link(p.id, v)}
                  options={[
                    { value: "none", label: "Non collegato" },
                    ...[...variantLabel.entries()].map(([value, label]) => ({
                      value,
                      label,
                    })),
                  ]}
                  className="w-64"
                  aria-label={`Articolo per ${p.name}`}
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {bringing && (
        <BringDialog
          items={overview.items.filter((i) => i.active)}
          editions={editions}
          onClose={() => setBringing(false)}
          onDone={() => router.refresh()}
        />
      )}
    </div>
  );
}

function BringDialog({
  items,
  editions,
  onClose,
  onDone,
}: {
  items: MerchOverview["items"];
  editions: EditionOption[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [edition, setEdition] = useState(editions[0]?.slug ?? "");
  async function confirm() {
    const res = await bringMerchToEditionAction(itemId, edition);
    if (!res.ok) return void toast.error(res.error);
    const added = res.data?.added ?? 0;
    toast.success(
      added
        ? `${added} prodotti aggiunti al catalogo dell’evento`
        : "L’articolo era già nel catalogo dell’evento",
    );
    onClose();
    onDone();
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Portare un articolo a un evento?"
      description="Nel catalogo dell’edizione si aggiunge un prodotto di cassa per ogni taglia, con il prezzo di listino. Prezzo, canali e pezzi si cambiano poi nel catalogo dell’edizione."
      confirmLabel="Aggiungi al catalogo"
      onConfirm={confirm}
    >
      <div className="flex flex-col gap-3">
        <Field label="Articolo" required>
          <Select
            value={itemId}
            onValueChange={setItemId}
            options={items.map((i) => ({ value: i.id, label: i.name }))}
          />
        </Field>
        <Field label="Evento" required>
          <Select
            value={edition}
            onValueChange={setEdition}
            options={editions.map((e) => ({ value: e.slug, label: e.title }))}
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}
