"use client";

import { Badge } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import type { MerchItemRow } from "@/server/domain/merch";
import { cn } from "@/components/ui";

/** Articoli con una riga per variante: pezzi in magazzino, prenotati, disponibili, venduti e incasso. */
export function MerchItemsTable({
  items,
  onOpen,
}: {
  items: MerchItemRow[];
  onOpen: (id: string) => void;
}) {
  return (
    <div className="mt-4 overflow-x-auto rounded-xl border border-border bg-surface">
      <table className="w-full text-body">
        <thead className="bg-surface-sunken text-left text-label text-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Articolo</th>
            <th className="px-3 py-2 text-right font-medium">In magazzino</th>
            <th className="px-3 py-2 text-right font-medium">Prenotati</th>
            <th className="px-3 py-2 text-right font-medium">Disponibili</th>
            <th className="px-3 py-2 text-right font-medium">Venduti</th>
            <th className="px-3 py-2 text-right font-medium">Incasso</th>
          </tr>
        </thead>
        {items.map((it) => (
          <tbody key={it.id} className="border-t border-border">
            <tr
              className="cursor-pointer hover:bg-surface-sunken"
              onClick={() => onOpen(it.id)}
            >
              <td className="px-3 py-2">
                <button
                  type="button"
                  className="text-left font-medium text-fg hover:underline"
                  onClick={() => onOpen(it.id)}
                >
                  {it.name}
                </button>
                <span className="ml-2 text-label text-muted">
                  {formatMoney(it.priceCents)}
                </span>
                {!it.active && (
                  <Badge tone="neutral" className="ml-2">
                    Non in vendita
                  </Badge>
                )}
                {it.marginCents != null && it.sold > 0 && (
                  <span className="block text-label text-muted">
                    Margine {formatMoney(it.marginCents)}
                  </span>
                )}
              </td>
              <Num v={it.inStock} strong />
              <Num v={it.reserved} strong />
              <Num v={it.inStock - it.reserved} strong warnNegative />
              <Num v={it.sold} strong />
              <td className="px-3 py-2 text-right font-medium tabular-nums">
                {formatMoney(it.revenueCents)}
              </td>
            </tr>
            {(it.variants.length > 1 || it.variants[0]?.label) &&
              it.variants
                .filter((v) => v.active || v.inStock || v.reserved || v.sold)
                .map((v) => (
                  <tr
                    key={v.id}
                    className={cn("text-muted", !v.active && "opacity-60")}
                  >
                    <td className="py-1 pl-8 pr-3">{v.label || "—"}</td>
                    <Num v={v.inStock} />
                    <Num v={v.reserved} />
                    <Num v={v.available} warnNegative />
                    <Num v={v.sold} />
                    <td className="px-3 py-1 text-right tabular-nums">
                      {formatMoney(v.revenueCents)}
                    </td>
                  </tr>
                ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function Num({
  v,
  strong,
  warnNegative,
}: {
  v: number;
  strong?: boolean;
  warnNegative?: boolean;
}) {
  return (
    <td
      className={cn(
        "px-3 text-right tabular-nums",
        strong ? "py-2 font-medium text-fg" : "py-1",
        warnNegative && v < 0 && "text-danger",
      )}
      title={
        warnNegative && v < 0
          ? `Mancano ${-v} pezzi per le prenotazioni`
          : undefined
      }
    >
      {v}
    </td>
  );
}
