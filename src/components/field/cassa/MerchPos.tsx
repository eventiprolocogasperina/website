'use client';

import { ArrowLeft, CheckCircle2, Minus, PackageCheck, Plus, Search, Shirt } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { EmptyState, ErrorState, Input, Skeleton, cn, focusRing } from '@/components/ui';
import { CassaError, cassaFetch, type PosProduct } from '@/lib/cash/types';
import { formatMoney } from '@/lib/money';
import type { CollectResult } from '@/server/domain/cash/collect';
import type { PosPickup, PosReserveResult } from '@/server/domain/merch/pos';
import { newIdempotencyKey, type ApiFn } from './api';
import { BigButton } from './Keypad';
import { Payment, type PaymentChoice } from './Payment';

type Props = { api: ApiFn; sessionId: string; products: PosProduct[]; onBack: () => void; onChanged: () => void };
type Tab = 'pickup' | 'reserve';

/**
 * Merch in cassa: "Da ritirare" (prenotazioni di ogni evento e fuori dagli eventi: incassa e consegna) e
 * "Prenota" (pagata subito, come una vendita, o al ritiro). I pezzi escono dal magazzino alla consegna.
 */
export function MerchPos({ api, sessionId, products, onBack, onChanged }: Props) {
  const merch = useMemo(() => products.filter((p) => p.merchAvailable != null && p.active), [products]);
  const [tab, setTab] = useState<Tab>('pickup');
  return (
    <div className="mx-auto w-full max-w-xl">
      <button type="button" onClick={onBack} className="mb-2 flex min-h-11 items-center gap-1 text-body text-muted">
        <ArrowLeft size={18} aria-hidden /> Torna alla vendita
      </button>
      <h2 className="mb-3 text-title font-semibold">Merchandising</h2>
      <div className="mb-4 grid grid-cols-2 gap-2" role="tablist" aria-label="Merchandising">
        {(
          [
            ['pickup', 'Da ritirare'],
            ['reserve', 'Prenota'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn('min-h-12 rounded-xl border text-body font-semibold', tab === id ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface text-fg', focusRing)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'pickup' ? (
        <Pickups api={api} sessionId={sessionId} onChanged={onChanged} />
      ) : (
        <Reserve api={api} sessionId={sessionId} products={merch} onDone={() => (onChanged(), setTab('pickup'))} />
      )}
    </div>
  );
}

function Pickups({ api, sessionId, onChanged }: { api: ApiFn; sessionId: string; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [retry, setRetry] = useState(0);
  const [orders, setOrders] = useState<PosPickup[] | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<PosPickup | null>(null);
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [done, setDone] = useState<{ code: string; paid: CollectResult | null; delivered: boolean } | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);

  useEffect(() => {
    let alive = true;
    const id = window.setTimeout(() => {
      cassaFetch<{ orders: PosPickup[] }>(api('merch', { q: q.trim() }))
        .then((r) => alive && (setOrders(r.orders), setError('')))
        .catch((e) => alive && setError((e as CassaError).message));
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [api, q, retry]);

  const post = <T,>(o: PosPickup, body: object) => cassaFetch<T>(api(`merch/${o.orderId}`), { method: 'POST', body: JSON.stringify(body) });

  /** Incassa (se c'è da pagare) e consegna: è il ritiro al banco. */
  async function pickup(o: PosPickup, choice: PaymentChoice | null) {
    setBusy(true);
    setActionError('');
    let paid: CollectResult | null = null;
    try {
      if (choice && o.dueCents > 0) {
        paid = await post<CollectResult>(o, {
          action: 'collect',
          cashSessionId: sessionId,
          method: choice.method,
          cashReceivedCents: choice.cashReceivedCents,
          idempotencyKey: key,
          expectedDueCents: o.dueCents,
        });
      }
      if (!o.delivered) await post(o, { action: 'deliver' });
      setDone({ code: o.code, paid, delivered: !o.delivered });
      onChanged();
    } catch (e) {
      setActionError(paid ? `Incassato, ma la consegna non è stata registrata: ${(e as CassaError).message}` : (e as CassaError).message);
    } finally {
      setBusy(false);
    }
  }

  const reset = () => (setDone(null), setPicked(null), setPaying(false), setActionError(''), setRetry((n) => n + 1));

  if (done) {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <CheckCircle2 size={56} className="text-success" aria-hidden />
        <p className="text-title font-semibold">{done.paid ? `Incassato ${formatMoney(done.paid.amountCents)}` : 'Fatto'}</p>
        <p className="text-body text-muted">
          Prenotazione {done.code}
          {done.paid ? ` · ${done.paid.method === 'cash' ? 'Contanti' : 'Carta (POS)'}` : ''}
          {done.paid?.changeCents ? ` · resto ${formatMoney(done.paid.changeCents)}` : ''}
        </p>
        {done.delivered && <p className="text-body">Consegnata: i pezzi sono usciti dal magazzino.</p>}
        <BigButton className="mt-2 w-full" onClick={reset}>
          Torna alle prenotazioni
        </BigButton>
      </div>
    );
  }

  if (picked && paying) {
    return (
      <div>
        <p className="mx-auto mb-1 w-full max-w-md text-body text-muted">
          {picked.code} · {picked.name} · {picked.summary}
        </p>
        <Payment
          totalCents={picked.dueCents}
          busy={busy}
          error={actionError}
          allowComplimentary={false}
          backLabel="Torna alla prenotazione"
          onBack={() => (setPaying(false), setActionError(''))}
          onConfirm={(c) => pickup(picked, c)}
        />
      </div>
    );
  }

  if (picked) {
    return (
      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="text-section font-semibold">{picked.name}</p>
        <p className="text-label text-muted">
          {picked.code} · {picked.where}
        </p>
        <p className="mt-3 text-body">{picked.summary}</p>
        <p className="mt-3 flex items-baseline justify-between rounded-xl bg-surface-sunken px-4 py-3">
          <span className="text-body">{picked.dueCents > 0 ? 'Da pagare' : 'Già pagata'}</span>
          <span className="text-title font-bold tabular-nums">{formatMoney(picked.dueCents > 0 ? picked.dueCents : picked.totalCents)}</span>
        </p>
        {actionError && (
          <p role="alert" className="mt-3 rounded-xl bg-danger-bg p-3 text-body text-danger">
            {actionError}
          </p>
        )}
        <div className="mt-4 flex flex-col gap-2">
          {picked.dueCents > 0 ? (
            <BigButton onClick={() => (setKey(newIdempotencyKey()), setPaying(true))} disabled={busy}>
              {picked.delivered ? 'Incassa' : 'Incassa e consegna'}
            </BigButton>
          ) : (
            <BigButton onClick={() => pickup(picked, null)} disabled={busy}>
              <PackageCheck size={20} aria-hidden /> {busy ? 'Registrazione…' : 'Consegna'}
            </BigButton>
          )}
          <BigButton tone="secondary" onClick={() => (setPicked(null), setActionError(''))} disabled={busy}>
            Torna all’elenco
          </BigButton>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="relative mb-3">
        <Search size={18} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome o codice della prenotazione" aria-label="Cerca una prenotazione" className="h-12 pl-10" />
      </div>
      {error ? (
        <ErrorState message={error} onRetry={() => setRetry((n) => n + 1)} />
      ) : !orders ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState icon={Shirt} title={q.trim() ? 'Nessuna prenotazione con questa ricerca' : 'Nessuna prenotazione da ritirare'} />
      ) : (
        <ul className="flex flex-col gap-2">
          {orders.map((o) => (
            <li key={o.orderId}>
              <button type="button" onClick={() => setPicked(o)} className={cn('flex w-full items-center gap-3 rounded-xl border border-border bg-surface p-3 text-left', focusRing)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-semibold">{o.name}</span>
                  <span className="block truncate text-label text-muted">
                    {o.code} · {o.summary}
                  </span>
                  <span className="block truncate text-caption text-muted">{o.where}</span>
                </span>
                <span className="text-right">
                  <span className={cn('block text-section font-bold tabular-nums', o.dueCents === 0 && 'text-success')}>{o.dueCents > 0 ? formatMoney(o.dueCents) : 'Pagata'}</span>
                  <span className="block text-caption text-muted">{o.delivered ? 'Consegnata' : 'Da consegnare'}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Reserve({ api, sessionId, products, onDone }: { api: ApiFn; sessionId: string; products: PosProduct[]; onDone: () => void }) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<PosReserveResult | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  const lines = Object.entries(qty).filter(([, n]) => n > 0);
  const total = lines.reduce((s, [id, n]) => s + (products.find((p) => p.id === id)?.priceCents ?? 0) * n, 0);
  const ready = lines.length > 0 && name.trim().length >= 2;

  async function submit(choice: PaymentChoice | null) {
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      const r = await cassaFetch<PosReserveResult>(api('merch'), {
        method: 'POST',
        body: JSON.stringify({
          cashSessionId: sessionId,
          contactName: name.trim(),
          contactPhone: phone.trim() || null,
          lines: lines.map(([productId, quantity]) => ({ productId, quantity })),
          pay: choice && choice.method !== 'complimentary' ? { method: choice.method, cashReceivedCents: choice.cashReceivedCents } : null,
          idempotencyKey: key,
          expectedTotalCents: total,
        }),
      });
      setDone(r);
    } catch (e) {
      setError((e as CassaError).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <CheckCircle2 size={56} className="text-success" aria-hidden />
        <p className="text-title font-semibold">Prenotazione {done.code}</p>
        <p className="text-body text-muted">{done.paid ? `Pagata ${formatMoney(done.totalCents)}` : `Da pagare al ritiro: ${formatMoney(done.totalCents)}`}</p>
        <p className="text-body">I pezzi restano in magazzino come prenotati finché non la consegni da «Da ritirare».</p>
        <BigButton
          className="mt-2 w-full"
          onClick={() => {
            setDone(null);
            setQty({});
            setName('');
            setPhone('');
            setPaying(false);
            setKey(newIdempotencyKey());
            onDone();
          }}
        >
          Fatto
        </BigButton>
      </div>
    );
  }

  if (paying) {
    return <Payment totalCents={total} busy={busy} error={error} allowComplimentary={false} backLabel="Torna alla prenotazione" onBack={() => (setPaying(false), setError(''))} onConfirm={submit} />;
  }

  if (!products.length) {
    return (
      <EmptyState icon={Shirt} title="Nessun articolo del merch su questa cassa" description="Dall’admin, in Merchandising › Agli eventi, porta gli articoli in questo evento e scegli le casse." />
    );
  }

  return (
    <div>
      <ul className="mb-4 flex flex-col gap-2">
        {products.map((p) => {
          const n = qty[p.id] ?? 0;
          const set = (v: number) => setQty((q) => ({ ...q, [p.id]: Math.max(0, Math.min(50, v)) }));
          return (
            <li key={p.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3">
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 block text-body font-semibold">{p.name}</span>
                <span className="block text-label text-muted tabular-nums">
                  {formatMoney(p.priceCents)} · {(p.merchAvailable ?? 0) <= 0 ? <span className="text-danger">magazzino vuoto</span> : `${p.merchAvailable} in magazzino`}
                </span>
              </span>
              <button
                type="button"
                onClick={() => set(n - 1)}
                disabled={!n}
                aria-label={`Togli ${p.name}`}
                className={cn('flex h-11 w-11 items-center justify-center rounded-lg border border-border disabled:opacity-40', focusRing)}
              >
                <Minus size={18} aria-hidden />
              </button>
              <span className="w-6 text-center text-section font-bold tabular-nums">{n}</span>
              <button
                type="button"
                onClick={() => set(n + 1)}
                aria-label={`Aggiungi ${p.name}`}
                className={cn('flex h-11 w-11 items-center justify-center rounded-lg border border-border', focusRing)}
              >
                <Plus size={18} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-label font-medium">Nome e cognome</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="h-12" autoComplete="off" />
        </label>
        <label className="block">
          <span className="mb-1 block text-label font-medium">Telefono (facoltativo)</span>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} inputMode="tel" className="h-12" autoComplete="off" />
        </label>
      </div>
      <p className="mb-3 flex items-baseline justify-between rounded-xl bg-surface-sunken px-4 py-3">
        <span className="text-body">Totale</span>
        <span className="text-title font-bold tabular-nums">{formatMoney(total)}</span>
      </p>
      {error && (
        <p role="alert" className="mb-3 rounded-xl bg-danger-bg p-3 text-body text-danger">
          {error}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <BigButton onClick={() => (setError(''), setPaying(true))} disabled={!ready || busy}>
          Paga ora
        </BigButton>
        <BigButton tone="secondary" onClick={() => submit(null)} disabled={!ready || busy}>
          {busy ? 'Registrazione…' : 'Paga al ritiro'}
        </BigButton>
      </div>
    </div>
  );
}
