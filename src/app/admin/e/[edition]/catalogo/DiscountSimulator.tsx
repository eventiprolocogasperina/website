'use client';

import { Minus, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IconButton } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import type { DiscountSimulation } from '@/server/domain/catalog';
import { simulateDiscountAction } from '../actions';

type Draft = { code: string; kind: 'percent' | 'fixed'; value: number; validFrom: string | null; validUntil: string | null; appliesToProductIds: string[]; active: boolean };

/**
 * "Prova il codice": si sceglie un carrello di esempio con i prodotti dell'edizione e il server lo
 * calcola con lo stesso conto di checkout e cassa, con lo sconto così com'è nel modulo (anche non salvato).
 */
export function DiscountSimulator({ edition, draft, products }: { edition: string; draft: Draft; products: { id: string; name: string; priceCents: number }[] }) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [result, setResult] = useState<DiscountSimulation | null>(null);
  const [error, setError] = useState('');
  const lines = Object.entries(qty)
    .filter(([, q]) => q > 0)
    .map(([productId, quantity]) => ({ productId, quantity }));
  const valid = Number.isInteger(draft.value) && draft.value > 0 && (draft.kind !== 'percent' || draft.value <= 100);
  const key = JSON.stringify({ draft, lines });

  useEffect(() => {
    if (!lines.length || !valid) return;
    let stale = false;
    const t = setTimeout(async () => {
      const res = await simulateDiscountAction(edition, { ...draft, maxUses: null, lines });
      if (stale) return;
      if (res.ok) {
        setResult(res.data);
        setError('');
      } else {
        setResult(null);
        setError(res.error);
      }
    }, 400);
    return () => {
      stale = true;
      clearTimeout(t);
    };
    // key riassume bozza e carrello: evita di rifare la prova a ogni render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, edition]);

  // Senza carrello o senza valore la prova di prima non vale più.
  const shown = lines.length && valid ? result : null;
  const shownError = lines.length && valid ? error : '';
  const change = (id: string, d: number) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(50, (q[id] ?? 0) + d)) }));

  return (
    <section className="rounded-lg border border-border bg-surface-sunken p-3" aria-label="Prova il codice">
      <h3 className="text-label font-semibold text-fg">Prova il codice</h3>
      <p className="mb-2 text-caption text-muted">Metti qualche prodotto nel carrello: vedi quanto toglie il codice, come al checkout e in cassa.</p>
      {products.length === 0 ? (
        <p className="text-caption text-muted">Aggiungi prima dei prodotti all’edizione.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {products.map((p) => (
            <li key={p.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-body">{p.name}</span>
              <span className="text-caption text-muted tabular-nums">{formatMoney(p.priceCents)}</span>
              <IconButton icon={Minus} label={`Togli ${p.name}`} size="sm" variant="ghost" onClick={() => change(p.id, -1)} disabled={!qty[p.id]} />
              <span className="w-6 text-center tabular-nums">{qty[p.id] ?? 0}</span>
              <IconButton icon={Plus} label={`Aggiungi ${p.name}`} size="sm" variant="ghost" onClick={() => change(p.id, 1)} />
            </li>
          ))}
        </ul>
      )}
      {!valid && lines.length > 0 && <p className="mt-2 text-caption text-muted">Indica prima il valore dello sconto.</p>}
      {shownError && <p className="mt-2 text-caption text-danger">{shownError}</p>}
      {shown && (
        <div className="mt-3 border-t border-border pt-2 text-body" aria-live="polite">
          {shown.lines.map((l) => (
            <div key={l.productId} className="flex justify-between gap-2 tabular-nums">
              <span className="truncate">
                {l.quantity} × {l.name}
              </span>
              <span>
                {l.discountCents > 0 && <span className="mr-2 text-caption text-success">−{formatMoney(l.discountCents)}</span>}
                {formatMoney(l.totalCents)}
              </span>
            </div>
          ))}
          <div className="mt-1 flex justify-between text-muted tabular-nums">
            <span>Senza codice</span>
            <span>{formatMoney(shown.subtotalCents)}</span>
          </div>
          <div className="flex justify-between font-semibold tabular-nums">
            <span>Con il codice</span>
            <span>
              {formatMoney(shown.totalCents)} <span className="text-success">(−{formatMoney(shown.discountCents)})</span>
            </span>
          </div>
          {shown.noEffect && <p className="mt-1 text-caption text-warning">Su questi prodotti il codice non vale: al checkout direbbe “non vale per questi prodotti”.</p>}
          {shown.todayProblem && <p className="mt-1 text-caption text-warning">Attenzione: oggi il codice {shown.todayProblem}, quindi verrebbe rifiutato.</p>}
        </div>
      )}
    </section>
  );
}
