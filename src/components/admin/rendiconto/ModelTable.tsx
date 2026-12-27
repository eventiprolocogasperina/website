'use client';

import { ChevronDown, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useState } from 'react';
import { setOverrideAction } from '@/app/admin/(org)/rendiconto/actions';
import { Badge, Button, MoneyInput, toast } from '@/components/ui';
import { BANK, CASH, MODEL_SECTIONS, TAX, TAX_INV, lineKey, modelTotals, type LineKey, type Values } from '@/lib/modello-d';
import { formatMoney } from '@/lib/money';
import type { Source } from '@/server/domain/rendiconto';

export type ModelTableProps = {
  year: number;
  values: Values;
  computed: Values;
  overrides: Values;
  previous: Values | null;
  sources: Source[];
  /** Bozza o importato: le voci si correggono; approvato: sola lettura. */
  editable: boolean;
  /** Bozza: c'è un valore calcolato da proporre. */
  draft: boolean;
};

const money = (c: number | undefined) => <span className="tabular-nums">{formatMoney(c ?? 0)}</span>;

type RowCtx = {
  values: Values;
  computed: Values;
  overrides: Values;
  previous: Values | null;
  sources: Source[];
  editable: boolean;
  draft: boolean;
  open: LineKey | null;
  busy: boolean;
  draftValue: number | null;
  onToggle: (k: LineKey) => void;
  onDraft: (v: number | null) => void;
  onSave: (k: LineKey, cents: number | null) => void;
};

function Row({ k, label, c }: { k: LineKey; label: string; c: RowCtx }) {
  const isOpen = c.open === k;
  const manual = k in c.overrides;
  const lineSources = c.sources.filter((s) => s.line === k);
  const expandable = c.editable || lineSources.length > 0;
  return (
    <>
      <tr className={expandable ? 'cursor-pointer hover:bg-surface-sunken' : undefined} onClick={() => expandable && c.onToggle(k)}>
        <td className="py-1.5 pr-2 pl-4">
          <span className="flex items-start gap-1.5">
            {expandable ? isOpen ? <ChevronDown size={14} className="mt-0.5 shrink-0 text-muted" /> : <ChevronRight size={14} className="mt-0.5 shrink-0 text-muted" /> : <span className="w-3.5 shrink-0" />}
            <span>
              {label}
              {manual && (
                <Badge tone="info" className="ml-2">
                  a mano
                </Badge>
              )}
            </span>
          </span>
        </td>
        <td className={`px-3 py-1.5 text-right ${c.values[k] ? 'text-fg' : 'text-muted'}`}>{money(c.values[k])}</td>
        {c.previous && <td className="px-3 py-1.5 text-right text-muted">{money(c.previous[k])}</td>}
      </tr>
      {isOpen && (
        <tr className="bg-surface-sunken">
          <td colSpan={c.previous ? 3 : 2} className="px-4 pt-1 pb-3">
            {lineSources.length > 0 && (
              <ul className="mb-2 flex flex-col gap-0.5 text-label text-muted">
                {lineSources.map((s) => (
                  <li key={s.label} className="flex justify-between gap-4">
                    {s.href ? (
                      <Link href={s.href} className="text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                        {s.label}
                      </Link>
                    ) : (
                      <span>{s.label}</span>
                    )}
                    {money(s.cents)}
                  </li>
                ))}
              </ul>
            )}
            {c.draft && (
              <p className="mb-2 text-label text-muted">
                Calcolato dai dati del sito e dalla prima nota: <strong className="text-fg">{formatMoney(c.computed[k] ?? 0)}</strong>
              </p>
            )}
            {c.editable && (
              <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                <MoneyInput value={c.draftValue} onValueChange={c.onDraft} allowNegative={k === CASH || k === BANK} aria-label={`Importo di ${label}`} className="w-36" />
                <Button size="sm" loading={c.busy} onClick={() => c.onSave(k, c.draftValue ?? 0)}>
                  Salva importo
                </Button>
                {c.draft && manual && (
                  <Button size="sm" variant="secondary" disabled={c.busy} onClick={() => c.onSave(k, null)}>
                    Usa il calcolato
                  </Button>
                )}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function Total({ label, cur, prev, strong, hasPrev }: { label: string; cur: number; prev?: number; strong?: boolean; hasPrev: boolean }) {
  return (
    <tr className={strong ? 'font-semibold' : 'font-medium'}>
      <td className="py-1.5 pr-2 pl-9">{label}</td>
      <td className="px-3 py-1.5 text-right">{money(cur)}</td>
      {hasPrev && <td className="px-3 py-1.5 text-right text-muted">{money(prev)}</td>}
    </tr>
  );
}

function Heading({ title, hasPrev }: { title: string; hasPrev: boolean }) {
  return (
    <tr className="bg-surface-sunken/60">
      <th scope="rowgroup" colSpan={hasPrev ? 3 : 2} className="px-4 pt-4 pb-1.5 text-left text-label font-semibold tracking-wide text-muted uppercase">
        {title}
      </th>
    </tr>
  );
}

/** Il Modello D voce per voce: valore, da dove viene, correzione a mano e confronto con l'anno prima. */
export function ModelTable({ year, values, computed, overrides, previous, sources, editable, draft }: ModelTableProps) {
  const router = useRouter();
  const [open, setOpen] = useState<LineKey | null>(null);
  const [draftValue, setDraftValue] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const t = modelTotals(values);
  const tp = previous ? modelTotals(previous) : null;
  const hasPrev = !!previous;

  async function save(key: LineKey, cents: number | null) {
    setBusy(true);
    const res = await setOverrideAction(year, key, cents);
    setBusy(false);
    if (!res.ok) return void toast.error(res.error);
    toast.success(cents === null ? 'Torna al valore calcolato' : 'Importo salvato');
    setOpen(null);
    router.refresh();
  }

  const c: RowCtx = {
    values,
    computed,
    overrides,
    previous,
    sources,
    editable,
    draft,
    open,
    busy,
    draftValue,
    onToggle: (k) => {
      setOpen(open === k ? null : k);
      setDraftValue(values[k] ?? 0);
    },
    onDraft: setDraftValue,
    onSave: save,
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-body">
        <thead>
          <tr className="border-b border-border text-left text-label text-muted">
            <th scope="col" className="px-4 py-2 font-medium">
              Voce
            </th>
            <th scope="col" className="w-36 px-3 py-2 text-right font-medium">
              {year}
            </th>
            {previous && (
              <th scope="col" className="w-36 px-3 py-2 text-right font-medium">
                {year - 1}
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {MODEL_SECTIONS.map((s) => {
            const st = t.sections.find((x) => x.id === s.id)!;
            const sp = tp?.sections.find((x) => x.id === s.id);
            return (
              <Fragment key={s.id}>
                <Heading hasPrev={hasPrev} title={s.out.title} />
                {s.out.lines.map((l, i) => (
                  <Row c={c} key={l + i} k={lineKey(s.id, 'U', i + 1)} label={`${i + 1}) ${l}`} />
                ))}
                <Total hasPrev={hasPrev} label="Totale uscite" cur={st.outCents} prev={sp?.outCents} />
                <Heading hasPrev={hasPrev} title={s.in.title} />
                {s.in.lines.map((l, i) => (
                  <Row c={c} key={l + i} k={lineKey(s.id, 'E', i + 1)} label={`${i + 1}) ${l}`} />
                ))}
                <Total hasPrev={hasPrev} label="Totale entrate" cur={st.inCents} prev={sp?.inCents} />
                {s.id === 'INV' && <Row c={c} k={TAX_INV} label="Imposte" />}
                {s.balanceLabel && <Total hasPrev={hasPrev} label={s.balanceLabel} cur={s.id === 'INV' ? t.investmentCents : st.balanceCents} prev={s.id === 'INV' ? tp?.investmentCents : sp?.balanceCents} strong />}
                {s.id === 'E' && (
                  <>
                    <Heading hasPrev={hasPrev} title="Risultato della gestione" />
                    <Total hasPrev={hasPrev} label="Totale oneri e costi" cur={t.totalOutCents} prev={tp?.totalOutCents} />
                    <Total hasPrev={hasPrev} label="Totale entrate della gestione" cur={t.totalInCents} prev={tp?.totalInCents} />
                    <Total hasPrev={hasPrev} label="Avanzo/disavanzo d’esercizio prima delle imposte" cur={t.beforeTaxCents} prev={tp?.beforeTaxCents} />
                    <Row c={c} k={TAX} label="Imposte" />
                    <Total hasPrev={hasPrev} label="Avanzo/disavanzo prima di investimenti e disinvestimenti" cur={t.operatingCents} prev={tp?.operatingCents} strong />
                  </>
                )}
              </Fragment>
            );
          })}
          <Heading hasPrev={hasPrev} title="Risultato complessivo" />
          <Total hasPrev={hasPrev} label="Avanzo/disavanzo complessivo" cur={t.overallCents} prev={tp?.overallCents} strong />
          <Heading hasPrev={hasPrev} title="Cassa e banca al 31/12" />
          <Row c={c} k={CASH} label="Cassa" />
          <Row c={c} k={BANK} label="Depositi bancari e postali" />
        </tbody>
      </table>
    </div>
  );
}
