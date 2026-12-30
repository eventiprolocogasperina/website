"use client";

import { Minus, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { createMerchOrderAction } from "@/app/admin/(org)/merchandising/actions";
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  RadioGroup,
  Sheet,
  SheetContent,
  Textarea,
  toast,
} from "@/components/ui";
import {
  MERCH_PAYMENT_LABELS,
  MERCH_PAYMENTS,
  type MerchPayment,
} from "@/lib/merch";
import { formatMoney } from "@/lib/money";
import type { MerchItemRow } from "@/server/domain/merch";

/** Nuova prenotazione o vendita a mano: chi, cosa (per taglia), se ha pagato e se l'ha già ritirata. */
export function MerchOrderSheet({
  items,
  onClose,
  onDone,
}: {
  items: MerchItemRow[];
  onClose: () => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [contactName, setName] = useState("");
  const [contactPhone, setPhone] = useState("");
  const [payment, setPayment] = useState<MerchPayment>("none");
  const [delivered, setDelivered] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const lines = Object.entries(qty).filter(([, q]) => q > 0);
  const total = useMemo(
    () =>
      lines.reduce(
        (sum, [variantId, q]) =>
          sum +
          q *
            (items.find((i) => i.variants.some((v) => v.id === variantId))
              ?.priceCents ?? 0),
        0,
      ),
    [lines, items],
  );
  const bump = (id: string, d: number) =>
    setQty((s) => ({ ...s, [id]: Math.max(0, (s[id] ?? 0) + d) }));

  async function submit() {
    setBusy(true);
    setError("");
    const res = await createMerchOrderAction({
      contactName,
      contactPhone,
      lines: lines.map(([variantId, quantity]) => ({ variantId, quantity })),
      payment,
      delivered,
      note,
      idempotencyKey,
    });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    toast.success(`Registrato: ordine ${res.data?.code ?? ""}`);
    onDone();
    onClose();
    router.refresh();
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title="Nuova prenotazione"
        description="Per chi chiede una maglietta fuori dagli eventi, o la compra subito."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Annulla
            </Button>
            <Button onClick={submit} loading={busy} disabled={!lines.length}>
              {lines.length ? `Registra · ${formatMoney(total)}` : "Registra"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nome e cognome" required>
              <Input
                value={contactName}
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
            </Field>
            <Field label="Telefono">
              <Input
                value={contactPhone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel"
                placeholder="Per avvisare quando è pronta"
              />
            </Field>
          </div>
          <section aria-label="Articoli" className="flex flex-col gap-3">
            {items.map((it) => (
              <div key={it.id} className="rounded-xl border border-border p-3">
                <p className="mb-2 font-medium text-fg">
                  {it.name}{" "}
                  <span className="text-label font-normal text-muted">
                    {formatMoney(it.priceCents)}
                  </span>
                </p>
                <ul className="flex flex-wrap gap-3">
                  {it.variants
                    .filter((v) => v.active)
                    .map((v) => (
                      <li key={v.id} className="flex items-center gap-1">
                        <span className="w-14 text-body text-fg">
                          {v.label || "Pezzi"}
                        </span>
                        <IconButton
                          icon={Minus}
                          label={`Togli ${v.label}`}
                          size="sm"
                          variant="secondary"
                          onClick={() => bump(v.id, -1)}
                          disabled={!qty[v.id]}
                        />
                        <span className="w-6 text-center tabular-nums">
                          {qty[v.id] ?? 0}
                        </span>
                        <IconButton
                          icon={Plus}
                          label={`Aggiungi ${v.label}`}
                          size="sm"
                          variant="secondary"
                          onClick={() => bump(v.id, 1)}
                        />
                        <span
                          className={
                            v.available - (qty[v.id] ?? 0) < 0
                              ? "text-caption text-danger"
                              : "text-caption text-muted"
                          }
                        >
                          {v.available} disp.
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </section>
          <Field label="Pagamento">
            <RadioGroup
              value={payment}
              onValueChange={(v) => setPayment(v as MerchPayment)}
              options={MERCH_PAYMENTS.map((p) => ({
                value: p,
                label: MERCH_PAYMENT_LABELS[p],
              }))}
              orientation="horizontal"
              aria-label="Pagamento"
            />
          </Field>
          <Checkbox
            checked={delivered}
            onCheckedChange={setDelivered}
            label="Già consegnata (i pezzi escono subito dal magazzino)"
          />
          <Field label="Nota">
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="Es. la ritira alla prossima riunione"
            />
          </Field>
          <p className="text-caption text-muted">
            Se mancano pezzi la prenotazione si registra lo stesso: il
            disponibile va sotto zero e sai quanti ordinarne.
          </p>
          {error && (
            <p role="alert" className="text-body text-danger">
              {error}
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
