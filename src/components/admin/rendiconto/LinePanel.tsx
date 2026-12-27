'use client';

import { PencilLine, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button, MoneyInput } from '@/components/ui';
import { BANK, CASH, type LineKey } from '@/lib/modello-d';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import type { Source } from '@/server/domain/rendiconto';

const money = (c: number) => <span className="tabular-nums">{formatMoney(c)}</span>;

export type LinePanelProps = {
  k: LineKey;
  label: string;
  /** Importo della riga nel modello. */
  value: number;
  computed: number;
  manual: boolean;
  items: Source[];
  editable: boolean;
  draft: boolean;
  busy: boolean;
  onAddEntry: () => void;
  onOpenEntry: (id: string) => void;
  onSave: (cents: number | null) => void;
};

/**
 * Dettaglio di una riga del modello (solo in compilazione): le voci che la formano, "Aggiungi voce"
 * (un movimento di prima nota già su questa riga) e, se serve, l'importo scritto a mano.
 */
export function LinePanel({ k, label, value, computed, manual, items, editable, draft, busy, onAddEntry, onOpenEntry, onSave }: LinePanelProps) {
  const [editing, setEditing] = useState(false);
  const [cents, setCents] = useState<number | null>(value);
  const balance = k === CASH || k === BANK;
  const itemsCents = items.reduce((s, i) => s + i.cents, 0);
  const difference = value - itemsCents;

  return (
    <div className="flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
      {!balance && (
        <div className="rounded-lg border border-border bg-surface">
          {items.length === 0 ? (
            <p className="px-3 py-2 text-label text-muted">Nessuna voce in questa riga.</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((i, n) => {
                const body = (
                  <>
                    <span className="w-20 shrink-0 text-label text-muted tabular-nums">{i.date ? formatDate(i.date, 'short') : ''}</span>
                    <span className="min-w-0 flex-1">
                      <span className="text-fg">{i.label}</span>
                      {i.detail && <span className="block text-label text-muted">{i.detail}</span>}
                    </span>
                    {money(i.cents)}
                  </>
                );
                const cls = 'flex w-full items-start gap-3 px-3 py-1.5 text-left text-body';
                return (
                  <li key={n}>
                    {i.entryId && editable ? (
                      <button type="button" className={`${cls} hover:bg-surface-sunken`} onClick={() => onOpenEntry(i.entryId!)}>
                        {body}
                      </button>
                    ) : i.href ? (
                      <Link href={i.href} className={`${cls} hover:bg-surface-sunken`}>
                        {body}
                      </Link>
                    ) : (
                      <div className={cls}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex justify-between gap-3 border-t border-border px-3 py-1.5 text-body font-medium">
            <span>Totale del dettaglio</span>
            {money(itemsCents)}
          </div>
          {difference !== 0 && (
            <div className="flex justify-between gap-3 border-t border-border px-3 py-1.5 text-body text-warning">
              <span>{manual ? 'Differenza con l’importo scritto a mano' : draft ? 'Differenza' : 'Differenza con l’importo importato o approvato'}</span>
              {money(difference)}
            </div>
          )}
        </div>
      )}
      {balance && draft && (
        <p className="text-label text-muted">
          Saldo atteso dai movimenti: <strong className="text-fg">{formatMoney(computed)}</strong>. Se l’estratto conto o la cassa contano un’altra cifra, scrivila qui.
        </p>
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          {draft && !balance && (
            <Button size="sm" icon={Plus} onClick={onAddEntry}>
              Aggiungi voce
            </Button>
          )}
          {!editing && (
            <Button size="sm" variant="ghost" icon={PencilLine} onClick={() => (setCents(value), setEditing(true))}>
              Scrivi l’importo a mano
            </Button>
          )}
          {editing && (
            <>
              <MoneyInput value={cents} onValueChange={setCents} allowNegative={balance} aria-label={`Importo di ${label}`} className="w-36" />
              <Button size="sm" loading={busy} onClick={() => onSave(cents ?? 0)}>
                Salva importo
              </Button>
            </>
          )}
          {draft && manual && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSave(null)}>
              Usa la somma del dettaglio
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
