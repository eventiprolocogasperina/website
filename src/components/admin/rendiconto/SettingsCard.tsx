'use client';

import { CheckCircle2, Lock, RotateCcw, TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { approveAction, discardImportAction, reopenAction, saveSettingsAction } from '@/app/admin/(org)/rendiconto/actions';
import { Button, Card, ConfirmDialog, Field, Input, MoneyInput, Textarea, toast } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import type { Rendiconto } from '@/server/domain/rendiconto';

type Props = {
  r: Pick<Rendiconto, 'year' | 'status' | 'header' | 'approvedOn' | 'legalRepresentative' | 'treasurer' | 'opening' | 'quadrature' | 'expected'>;
  canReopen: boolean;
};

/** Saldi d'apertura, intestazione, firme, controllo di quadratura e approvazione. */
export function SettingsCard({ r, canReopen }: Props) {
  const router = useRouter();
  const locked = r.status === 'approved';
  const [form, setForm] = useState({
    header: r.header,
    approvedOn: r.approvedOn ?? '',
    legalRepresentative: r.legalRepresentative ?? '',
    treasurer: r.treasurer ?? '',
    openingCashCents: r.opening.fromPrevious ? null : r.opening.cash,
    openingBankCents: r.opening.fromPrevious ? null : r.opening.bank,
  });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'approve' | 'reopen' | 'discard' | null>(null);
  const [reason, setReason] = useState('');
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const q = r.quadrature;

  async function save() {
    setBusy(true);
    const res = await saveSettingsAction(r.year, form);
    setBusy(false);
    if (!res.ok) return void toast.error(res.error);
    toast.success('Dati salvati');
    router.refresh();
  }

  async function run(kind: 'approve' | 'reopen' | 'discard') {
    const res = kind === 'approve' ? await approveAction(r.year) : kind === 'reopen' ? await reopenAction(r.year, reason) : await discardImportAction(r.year);
    if (!res.ok) return void toast.error(res.error);
    toast.success(kind === 'approve' ? 'Rendiconto approvato' : kind === 'reopen' ? 'Rendiconto riaperto' : 'Importazione scartata');
    setConfirm(null);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <Card title="Controllo di quadratura" description="Cassa e banca al 31/12 dell’anno prima, più l’avanzo dell’anno, devono dare cassa e banca al 31/12.">
        <dl className="grid grid-cols-1 gap-2 text-body sm:grid-cols-2">
          <dt className="text-muted">Cassa e banca al 31/12/{r.year - 1}</dt>
          <dd className="text-right tabular-nums">{formatMoney(q.openingCents)}</dd>
          <dt className="text-muted">Avanzo/disavanzo complessivo</dt>
          <dd className="text-right tabular-nums">{formatMoney(q.overallCents)}</dd>
          <dt className="text-muted">Cassa e banca al 31/12/{r.year}</dt>
          <dd className="text-right tabular-nums">{formatMoney(q.actualCents)}</dd>
          <dt className="font-medium">Differenza</dt>
          <dd className={`text-right font-semibold tabular-nums ${q.differenceCents ? 'text-danger' : 'text-success'}`}>{formatMoney(q.differenceCents)}</dd>
        </dl>
        <p className={`mt-3 flex items-center gap-2 text-body ${q.differenceCents ? 'text-danger' : 'text-success'}`}>
          {q.differenceCents ? <TriangleAlert size={16} /> : <CheckCircle2 size={16} />}
          {q.differenceCents
            ? 'La quadratura non torna. Se hai scritto a mano i saldi di fine anno, manca qualche movimento: controlla la prima nota e i costi pagati.'
            : 'Quadratura OK.'}
        </p>
        {r.status === 'draft' && (
          <p className="mt-2 text-label text-muted">
            Saldi attesi dai movimenti: cassa {formatMoney(r.expected.cash)}, banca {formatMoney(r.expected.bank)}. Se l’estratto conto o la cassa contano un’altra cifra, scrivila nelle voci “Cassa” e “Depositi bancari” del Modello D.
          </p>
        )}
      </Card>

      <Card title="Intestazione, saldi d’apertura e firme">
        <fieldset disabled={locked} className="flex flex-col gap-4">
          <Field label="Intestazione" help="Nome dell’associazione, codice fiscale e sede, come in testa al rendiconto.">
            <Textarea value={form.header} onChange={(e) => set({ header: e.target.value })} rows={2} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Cassa al 1° gennaio ${r.year}`} help={r.opening.fromPrevious ? `Vuoto: quella al 31/12/${r.year - 1} (${formatMoney(r.opening.cash)}).` : undefined}>
              <MoneyInput value={form.openingCashCents} onValueChange={(openingCashCents) => set({ openingCashCents })} allowNegative />
            </Field>
            <Field label={`Banca al 1° gennaio ${r.year}`} help={r.opening.fromPrevious ? `Vuoto: quella al 31/12/${r.year - 1} (${formatMoney(r.opening.bank)}).` : undefined}>
              <MoneyInput value={form.openingBankCents} onValueChange={(openingBankCents) => set({ openingBankCents })} allowNegative />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Data di approvazione" help="Dell’assemblea dei soci.">
              <Input type="date" value={form.approvedOn} onChange={(e) => set({ approvedOn: e.target.value })} />
            </Field>
            <Field label="Legale rappresentante">
              <Input value={form.legalRepresentative} onChange={(e) => set({ legalRepresentative: e.target.value })} />
            </Field>
            <Field label="Tesoriere">
              <Input value={form.treasurer} onChange={(e) => set({ treasurer: e.target.value })} />
            </Field>
          </div>
          {!locked && (
            <div>
              <Button onClick={save} loading={busy}>
                Salva dati
              </Button>
            </div>
          )}
        </fieldset>
      </Card>

      <Card title="Approvazione">
        {r.status === 'draft' && (
          <>
            <p className="text-body text-muted">Approvando, gli importi di oggi si bloccano: diventano il rendiconto da depositare al RUNTS e il confronto dell’anno prossimo. Servono la data di approvazione e la quadratura a zero.</p>
            <Button className="mt-3" icon={Lock} onClick={() => setConfirm('approve')}>
              Approva rendiconto {r.year}
            </Button>
          </>
        )}
        {r.status === 'approved' && (
          <>
            <p className="text-body text-muted">Approvato: gli importi sono bloccati.</p>
            {canReopen && (
              <Button className="mt-3" variant="secondary" icon={RotateCcw} onClick={() => setConfirm('reopen')}>
                Riapri rendiconto
              </Button>
            )}
          </>
        )}
        {r.status === 'imported' && (
          <>
            <p className="text-body text-muted">Importato da Excel: gli importi sono quelli del file (puoi correggerli voce per voce). Valgono come confronto per il {r.year + 1}.</p>
            <Button className="mt-3" variant="secondary" icon={RotateCcw} onClick={() => setConfirm('discard')}>
              Scarta l’importazione e calcola dai dati
            </Button>
          </>
        )}
      </Card>

      <ConfirmDialog
        open={confirm === 'approve'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Approvare il rendiconto ${r.year}?`}
        description="Gli importi si bloccano. La prima nota dell’anno non si potrà più modificare. Solo il titolare può riaprirlo."
        confirmLabel="Approva rendiconto"
        onConfirm={() => run('approve')}
      />
      <ConfirmDialog
        open={confirm === 'reopen'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Riaprire il rendiconto ${r.year}?`}
        description="Torna in bozza e gli importi si ricalcolano dai dati. L’operazione resta nel registro attività."
        confirmLabel="Riapri rendiconto"
        tone="danger"
        onConfirm={() => run('reopen')}
      >
        <Field label="Motivo" required>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Es. correzione chiesta dal commercialista" />
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'discard'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Scartare gli importi importati?"
        description="L’anno torna in bozza e gli importi si calcolano dai dati del sito e dalla prima nota. Puoi reimportare il file quando vuoi."
        confirmLabel="Scarta importazione"
        tone="danger"
        onConfirm={() => run('discard')}
      />
    </div>
  );
}
