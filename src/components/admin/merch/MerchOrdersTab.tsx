"use client";

import { Check, ExternalLink, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  cancelMerchOrderAction,
  payMerchOrderAction,
  setMerchDeliveredAction,
} from "@/app/admin/(org)/merchandising/actions";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Select,
  StatusBadge,
  Tabs,
  toast,
} from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { MERCH_PAYMENT_LABELS } from "@/lib/merch";
import { formatMoney } from "@/lib/money";

export type MerchOrderView = {
  orderId: string;
  code: string;
  status: string;
  totalCents: number;
  contactName: string;
  contactPhone: string | null;
  deliveredAt: string | null;
  createdAt: string;
  lines: Array<{ name: string; quantity: number }>;
};

type Method = "cash" | "card_pos" | "bank_transfer";
const LIVE = ["pending", "paid", "partially_refunded"];

/** Prenotazioni e vendite a mano: da consegnare, da incassare, tutte. Consegna, incasso e annullo in un clic. */
export function MerchOrdersTab({
  orders,
  canSell,
}: {
  orders: MerchOrderView[];
  canSell: boolean;
}) {
  const [view, setView] = useState("open");
  const [paying, setPaying] = useState<MerchOrderView | null>(null);
  const [cancelling, setCancelling] = useState<MerchOrderView | null>(null);
  const router = useRouter();
  const isOpen = (o: MerchOrderView) =>
    LIVE.includes(o.status) && (!o.deliveredAt || o.status === "pending");
  const shown =
    view === "open"
      ? orders.filter(isOpen)
      : view === "deliver"
        ? orders.filter((o) => LIVE.includes(o.status) && !o.deliveredAt)
        : orders;

  async function deliver(o: MerchOrderView, delivered: boolean) {
    const res = await setMerchDeliveredAction(o.orderId, delivered);
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      delivered ? `${o.code} consegnato` : `${o.code} di nuovo da consegnare`,
    );
    router.refresh();
  }

  return (
    <div className="mt-4 flex flex-col gap-3">
      <Tabs
        aria-label="Filtro prenotazioni"
        value={view}
        onValueChange={setView}
        items={[
          {
            value: "open",
            label: "Aperte",
            count: orders.filter(isOpen).length,
          },
          {
            value: "deliver",
            label: "Da consegnare",
            count: orders.filter(
              (o) => LIVE.includes(o.status) && !o.deliveredAt,
            ).length,
          },
          { value: "all", label: "Tutte", count: orders.length },
        ]}
      />
      {shown.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title={orders.length ? "Niente da fare qui" : "Nessuna prenotazione"}
          description="Le prenotazioni e le vendite fatte a mano compaiono qui. Quelle degli eventi sono nella scheda “Agli eventi”."
        />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {shown.map((o) => (
            <li
              key={o.orderId}
              className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-body">
                  <span className="font-medium text-fg">{o.contactName}</span>
                  {o.contactPhone && (
                    <a
                      href={`tel:${o.contactPhone.replace(/\s/g, "")}`}
                      className="text-label text-primary hover:underline"
                    >
                      {o.contactPhone}
                    </a>
                  )}
                  <StatusBadge
                    status={o.status}
                    label={o.status === "pending" ? "Da incassare" : undefined}
                  />
                  {LIVE.includes(o.status) &&
                    (o.deliveredAt ? (
                      <Badge tone="success">Consegnato</Badge>
                    ) : (
                      <Badge tone="warning">Da consegnare</Badge>
                    ))}
                </p>
                <p className="text-label text-muted">
                  {o.lines.map((l) => `${l.quantity} × ${l.name}`).join(", ")} ·{" "}
                  {formatMoney(o.totalCents)} ·{" "}
                  {formatDate(o.createdAt, "short")} ·{" "}
                  <Link
                    href={`/admin/ordini/${o.code}`}
                    className="inline-flex items-center gap-0.5 hover:underline"
                  >
                    {o.code} <ExternalLink className="size-3" aria-hidden />
                  </Link>
                </p>
              </div>
              {canSell && LIVE.includes(o.status) && (
                <div className="flex flex-wrap gap-2">
                  {o.status === "pending" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setPaying(o)}
                    >
                      Incassa
                    </Button>
                  )}
                  {o.deliveredAt ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => deliver(o, false)}
                    >
                      Non consegnato
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      icon={Check}
                      onClick={() => deliver(o, true)}
                    >
                      Consegnato
                    </Button>
                  )}
                  {o.status === "pending" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setCancelling(o)}
                    >
                      Annulla
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {paying && (
        <PayDialog
          order={paying}
          onClose={() => setPaying(null)}
          onDone={() => router.refresh()}
        />
      )}
      {cancelling && (
        <CancelDialog
          order={cancelling}
          onClose={() => setCancelling(null)}
          onDone={() => router.refresh()}
        />
      )}
    </div>
  );
}

function PayDialog({
  order,
  onClose,
  onDone,
}: {
  order: MerchOrderView;
  onClose: () => void;
  onDone: () => void;
}) {
  const [method, setMethod] = useState<Method>("cash");
  async function confirm() {
    const res = await payMerchOrderAction(order.orderId, method);
    if (!res.ok) return void toast.error(res.error);
    toast.success(`${order.code} pagato`);
    onClose();
    onDone();
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Incassare ${formatMoney(order.totalCents)} da ${order.contactName}?`}
      description="Si registra il pagamento e la ricevuta si scarica dalla scheda dell’ordine."
      confirmLabel="Segna come pagato"
      onConfirm={confirm}
    >
      <Field label="Come ha pagato">
        <Select
          value={method}
          onValueChange={(v) => setMethod(v as Method)}
          options={(["cash", "card_pos", "bank_transfer"] as const).map(
            (m) => ({ value: m, label: MERCH_PAYMENT_LABELS[m] }),
          )}
        />
      </Field>
    </ConfirmDialog>
  );
}

function CancelDialog({
  order,
  onClose,
  onDone,
}: {
  order: MerchOrderView;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  async function confirm() {
    const res = await cancelMerchOrderAction(order.orderId, reason);
    if (!res.ok) return void toast.error(res.error);
    toast.success(`${order.code} annullato`);
    onClose();
    onDone();
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Annullare la prenotazione di ${order.contactName}?`}
      description="I pezzi tornano disponibili. L’ordine resta nello storico come annullato."
      confirmLabel="Annulla prenotazione"
      tone="danger"
      onConfirm={confirm}
    >
      <Field label="Motivo" required>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Es. non la vuole più"
        />
      </Field>
    </ConfirmDialog>
  );
}
