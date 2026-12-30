"use client";

import { PackagePlus, Plus, Ruler, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  adjustMerchStockAction,
  saveMerchItemAction,
  variantMovementsAction,
} from "@/app/admin/(org)/merchandising/actions";
import {
  Button,
  ConfirmDialog,
  Field,
  IconButton,
  Input,
  MoneyInput,
  Select,
  Sheet,
  SheetContent,
  Switch,
  Textarea,
  toast,
} from "@/components/ui";
import { formatDate } from "@/lib/dates";
import type { MerchItemRow, MerchVariantRow } from "@/server/domain/merch";

type VariantForm = { id: string | null; label: string; active: boolean };
type Movement = {
  id: string;
  kind: string;
  quantity: number;
  reason: string | null;
  at: string;
  by: string | null;
};
type StockMode = "load" | "count" | "correction";

const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

/** Articolo: dati e varianti (taglie, colori), poi per ogni variante carichi, conteggi e storico. */
export function MerchItemSheet({
  item,
  canWrite,
  onClose,
}: {
  item: MerchItemRow | null;
  canWrite: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: item?.name ?? "",
    description: item?.description ?? "",
    priceCents: item?.priceCents ?? null,
    costCents: item?.costCents ?? null,
    active: item?.active ?? true,
  });
  const [variants, setVariants] = useState<VariantForm[]>(
    item?.variants.map((v) => ({
      id: v.id,
      label: v.label,
      active: v.active,
    })) ?? [{ id: null, label: "", active: true }],
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [stock, setStock] = useState<{
    variant: MerchVariantRow;
    mode: StockMode;
  } | null>(null);
  const set = (patch: Partial<typeof form>) =>
    setForm((f) => ({ ...f, ...patch }));
  const setVariant = (i: number, patch: Partial<VariantForm>) =>
    setVariants((vs) => vs.map((v, j) => (j === i ? { ...v, ...patch } : v)));

  function addSizes() {
    setVariants((vs) => {
      const kept = vs.filter((v) => v.id || v.label.trim());
      const have = new Set(kept.map((v) => v.label.trim().toLowerCase()));
      return [
        ...kept,
        ...SIZES.filter((s) => !have.has(s.toLowerCase())).map((label) => ({
          id: null,
          label,
          active: true,
        })),
      ];
    });
  }

  async function submit() {
    setBusy(true);
    setError("");
    const res = await saveMerchItemAction(item?.id ?? null, {
      ...form,
      priceCents: form.priceCents ?? -1,
      variants,
    });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    toast.success(
      item
        ? "Articolo salvato"
        : "Articolo aggiunto: ora carica i pezzi che avete",
    );
    onClose();
    router.refresh();
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={item ? item.name : "Nuovo articolo"}
        description={
          item
            ? `${item.inStock} in magazzino · ${item.reserved} prenotati · ${item.sold} venduti`
            : "Es. T-shirt Pro Loco 2026, con le taglie."
        }
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Chiudi
            </Button>
            {canWrite && (
              <Button onClick={submit} loading={busy}>
                Salva articolo
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <fieldset disabled={!canWrite} className="flex flex-col gap-4">
            <Field label="Nome" required>
              <Input
                value={form.name}
                onChange={(e) => set({ name: e.target.value })}
                placeholder="Es. T-shirt Pro Loco"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="Prezzo di vendita"
                required
                help="Lo usano le prenotazioni; agli eventi puoi cambiarlo nel catalogo."
              >
                <MoneyInput
                  value={form.priceCents}
                  onValueChange={(priceCents) => set({ priceCents })}
                />
              </Field>
              <Field
                label="Costo di un pezzo"
                help="Facoltativo, per il margine."
              >
                <MoneyInput
                  value={form.costCents}
                  onValueChange={(costCents) => set({ costCents })}
                />
              </Field>
            </div>
            <Field label="Descrizione">
              <Textarea
                value={form.description}
                onChange={(e) => set({ description: e.target.value })}
                rows={2}
                placeholder="Es. cotone, colore nero, logo davanti"
              />
            </Field>
            <Switch
              checked={form.active}
              onCheckedChange={(active) => set({ active })}
              label="In vendita"
              description="Spento, non si può più prenotare né portare agli eventi. Lo storico resta."
            />
            <section aria-label="Varianti" className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h3 className="text-label font-medium text-muted">
                  Taglie o varianti
                </h3>
                {canWrite && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Ruler}
                      onClick={addSizes}
                    >
                      XS–XXL
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Plus}
                      onClick={() =>
                        setVariants((vs) => [
                          ...vs,
                          { id: null, label: "", active: true },
                        ])
                      }
                    >
                      Aggiungi
                    </Button>
                  </div>
                )}
              </div>
              <p className="text-caption text-muted">
                Un articolo senza taglie ha una sola riga vuota. Per colori
                diversi scrivi “Nera · M”.
              </p>
              <ul className="flex flex-col gap-2">
                {variants.map((v, i) => {
                  const row = item?.variants.find((x) => x.id === v.id);
                  return (
                    <li
                      key={v.id ?? `new-${i}`}
                      className="flex items-center gap-2"
                    >
                      <Input
                        value={v.label}
                        onChange={(e) =>
                          setVariant(i, { label: e.target.value })
                        }
                        placeholder={
                          variants.length === 1 ? "Taglia unica" : "Es. M"
                        }
                        aria-label="Nome della variante"
                        className="w-40"
                      />
                      <Switch
                        checked={v.active}
                        onCheckedChange={(active) => setVariant(i, { active })}
                        label="Attiva"
                      />
                      {row && (
                        <span className="ml-auto text-label tabular-nums text-muted">
                          {row.inStock} in magazzino
                        </span>
                      )}
                      {!v.id && canWrite && variants.length > 1 && (
                        <IconButton
                          icon={X}
                          label="Togli"
                          onClick={() =>
                            setVariants((vs) => vs.filter((_, j) => j !== i))
                          }
                          className="ml-auto"
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </fieldset>
          {error && (
            <p role="alert" className="text-body text-danger">
              {error}
            </p>
          )}
          {item && (
            <StockSection
              item={item}
              canWrite={canWrite}
              onAction={(variant, mode) => setStock({ variant, mode })}
            />
          )}
        </div>
        {stock && (
          <StockDialog
            variant={stock.variant}
            mode={stock.mode}
            itemName={item?.name ?? ""}
            onClose={() => setStock(null)}
            onDone={() => {
              setStock(null);
              router.refresh();
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function StockSection({
  item,
  canWrite,
  onAction,
}: {
  item: MerchItemRow;
  canWrite: boolean;
  onAction: (v: MerchVariantRow, mode: StockMode) => void;
}) {
  const [shown, setShown] = useState(
    item.variants.find((v) => v.active)?.id ?? item.variants[0]?.id ?? "",
  );
  const [moves, setMoves] = useState<Movement[] | null>(null);
  const variant = item.variants.find((v) => v.id === shown);
  useEffect(() => {
    if (!shown) return;
    void variantMovementsAction(shown).then((r) =>
      setMoves(r.ok ? ((r.data ?? []) as Movement[]) : []),
    );
  }, [shown, item]);
  if (!variant) return null;
  return (
    <section
      aria-label="Magazzino"
      className="flex flex-col gap-3 rounded-xl border border-border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-label font-medium text-muted">Magazzino</h3>
        {item.variants.length > 1 && (
          <Select
            value={shown}
            onValueChange={setShown}
            options={item.variants.map((v) => ({
              value: v.id,
              label: v.label || "Taglia unica",
            }))}
            className="w-40"
          />
        )}
        <span className="text-body text-fg tabular-nums">
          {variant.inStock} in magazzino · {variant.reserved} prenotati ·{" "}
          {variant.available} disponibili
        </span>
      </div>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={PackagePlus}
            onClick={() => onAction(variant, "load")}
          >
            Carica pezzi
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onAction(variant, "count")}
          >
            Ho contato i pezzi
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onAction(variant, "correction")}
          >
            Rettifica (persi, omaggi)
          </Button>
        </div>
      )}
      {!moves ? (
        <p className="text-body text-muted">Carico…</p>
      ) : moves.length === 0 ? (
        <p className="text-body text-muted">
          Nessun carico per questa variante.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {moves.map((m) => (
            <li key={m.id} className="px-3 py-2 text-body">
              <span className="text-fg">
                {m.kind === "load" ? "Carico" : "Rettifica"} ·{" "}
                {m.quantity > 0 ? `+${m.quantity}` : m.quantity} pz
              </span>
              <span className="block text-label text-muted">
                {formatDate(m.at, "short")}
                {m.by ? ` · ${m.by}` : ""}
                {m.reason ? ` · ${m.reason}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-caption text-muted">
        I pezzi venduti agli eventi e quelli consegnati escono da soli: qui
        segni solo arrivi e correzioni.
      </p>
    </section>
  );
}

const STOCK_TITLES: Record<StockMode, string> = {
  load: "Caricare pezzi?",
  count: "Quanti pezzi hai contato?",
  correction: "Rettificare il magazzino?",
};

function StockDialog({
  variant,
  mode,
  itemName,
  onClose,
  onDone,
}: {
  variant: MerchVariantRow;
  mode: StockMode;
  itemName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [qty, setQty] = useState(
    mode === "count" ? String(variant.inStock) : mode === "load" ? "" : "-1",
  );
  const [reason, setReason] = useState("");
  const name = `${itemName}${variant.label ? ` · ${variant.label}` : ""}`;
  async function confirm() {
    const res = await adjustMerchStockAction(variant.id, {
      mode,
      quantity: Number(qty),
      reason,
    });
    if (!res.ok) return void toast.error(res.error);
    toast.success(`${name}: ${res.data?.inStock ?? ""} in magazzino`);
    onDone();
  }
  const description =
    mode === "load"
      ? `${name}: oggi ${variant.inStock} in magazzino. Scrivi quanti pezzi sono arrivati.`
      : mode === "count"
        ? `${name}: il sistema ne conta ${variant.inStock}. Scrivi quanti ne hai in mano: la differenza diventa una rettifica.`
        : `${name}: scrivi + o − (es. -2 per due magliette regalate o perse).`;
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={STOCK_TITLES[mode]}
      description={description}
      confirmLabel="Salva"
      onConfirm={confirm}
    >
      <div className="flex flex-col gap-3">
        <Field label={mode === "count" ? "Pezzi contati" : "Pezzi"} required>
          <Input
            type="number"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            autoFocus
          />
        </Field>
        <Field
          label={mode === "load" ? "Nota" : "Motivo"}
          required={mode !== "load"}
        >
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              mode === "load"
                ? "Es. ordine tipografia di dicembre"
                : "Es. conteggio di fine anno"
            }
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}
