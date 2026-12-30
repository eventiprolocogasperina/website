'use client';

import { Ban, NotebookPen, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { saveEntryAction, voidEntryAction } from '@/app/admin/(org)/rendiconto/actions';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, MoneyInput, Select, Sheet, SheetContent, Textarea, toast } from '@/components/ui';
import { formatDate } from '@/lib/dates';
import { LINES, lineLabel } from '@/lib/modello-d';
import { formatMoney } from '@/lib/money';
import type { EntryInput, EntryRow } from '@/server/domain/rendiconto';

const ACCOUNTS = { cash: 'Cassa contanti', bank: 'Conto bancario' } as const;
const NONE = 'none';
/** Le voci più usate dalla prima nota in cima all'elenco. */
const COMMON = ['A.E1', 'A.E4', 'A.E5', 'A.E6', 'A.E8', 'D.U1', 'D.E1', 'A.U2', 'E.U2'];
const LINE_OPTIONS = [
  { value: 'transfer', label: 'Giroconto tra cassa e banca (es. versamento dei contanti)' },
  ...COMMON.map((k) => ({ value: k, label: lineLabel(k) })),
  ...LINES.filter((l) => !COMMON.includes(l.key)).map((l) => ({ value: l.key, label: lineLabel(l.key) })),
];

type Props = { year: number; rows: EntryRow[]; editable: boolean; editions: Array<{ id: string; title: string }> };

/** Prima nota: movimenti che non passano dal sito, con annullamento (mai cancellazione). */
export function EntriesManager({ year, rows, editable, editions }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState<EntryRow | 'new' | null>(null);
  const [voiding, setVoiding] = useState<EntryRow | null>(null);
  const [reason, setReason] = useState('');

  async function confirmVoid() {
    if (!voiding) return;
    const res = await voidEntryAction(voiding.id, reason);
    if (!res.ok) return void toast.error(res.error);
    toast.success('Movimento annullato');
    setReason('');
    setVoiding(null);
    router.refresh();
  }

  return (
    <Card
      id="prima-nota"
      title="Prima nota"
      description="Quote associative, contributi del Comune, sponsor, donazioni, commissioni Nexi e spese bancarie: tutto quello che non passa dal sito. Biglietti, cassa e costi si contano da soli."
      actions={
        editable && (
          <Button icon={Plus} size="sm" onClick={() => setEditing('new')}>
            Aggiungi movimento
          </Button>
        )
      }
      flush
    >
      {rows.length === 0 ? (
        <EmptyState icon={NotebookPen} title={`Nessun movimento nel ${year}`} description="Aggiungi le entrate e le uscite che non passano dal sito." />
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setEditing(r)} className="flex w-full items-start justify-between gap-4 px-4 py-2.5 text-left hover:bg-surface-sunken">
                <span className="min-w-0">
                  <span className={r.voidedAt ? 'text-muted line-through' : 'text-fg'}>{r.description}</span>
                  <span className="block text-label text-muted">
                    {formatDate(r.entryDate, 'short')} · {r.line ? lineLabel(r.line) : `Giroconto: ${ACCOUNTS[r.account as 'cash']} → ${ACCOUNTS[r.toAccount as 'cash']}`}
                    {r.line ? ` · ${ACCOUNTS[r.account as 'cash']}` : ''}
                    {r.editionTitle ? ` · ${r.editionTitle}` : ''}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {r.voidedAt && <Badge>Annullato</Badge>}
                  <span className={`tabular-nums ${r.voidedAt ? 'text-muted line-through' : ''}`}>{formatMoney(r.amountCents)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <EntrySheet
          year={year}
          row={editing === 'new' ? null : editing}
          readOnly={!editable || (editing !== 'new' && !!editing.voidedAt)}
          editions={editions}
          onClose={() => setEditing(null)}
          onVoid={editing !== 'new' ? () => (setVoiding(editing), setEditing(null)) : undefined}
          onSave={async (input) => {
            const res = await saveEntryAction(editing === 'new' ? null : editing.id, input);
            if (!res.ok) return res.error;
            toast.success(editing === 'new' ? 'Movimento registrato' : 'Movimento salvato');
            setEditing(null);
            router.refresh();
            return null;
          }}
        />
      )}
      <ConfirmDialog
        open={!!voiding}
        onOpenChange={(o) => !o && setVoiding(null)}
        title="Annullare il movimento?"
        description="Resta nella prima nota, barrato, e non conta più nel rendiconto. Non si cancella."
        confirmLabel="Annulla movimento"
        cancelLabel="Tienilo"
        onConfirm={confirmVoid}
      >
        <Field label="Motivo" required>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Es. registrato due volte" />
        </Field>
      </ConfirmDialog>
    </Card>
  );
}

/** Movimento di prima nota: nuovo (con la voce già scelta, se si apre da una riga del modello) o esistente. */
export function EntrySheet({
  year,
  row,
  defaultLine,
  readOnly,
  editions,
  onClose,
  onSave,
  onVoid,
}: {
  year: number;
  row: EntryRow | null;
  defaultLine?: string;
  readOnly: boolean;
  editions: Props['editions'];
  onClose: () => void;
  onSave: (input: EntryInput) => Promise<string | null>;
  onVoid?: () => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    entryDate: row?.entryDate ?? (today.startsWith(String(year)) ? today : `${year}-12-31`),
    line: row ? (row.line ?? 'transfer') : (defaultLine ?? ''),
    description: row?.description ?? '',
    amountCents: row?.amountCents ?? null,
    account: (row?.account ?? 'bank') as 'cash' | 'bank',
    editionId: row?.editionId ?? NONE,
    notes: row?.notes ?? '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const transfer = form.line === 'transfer';

  async function submit() {
    if (!form.line) return setError('Scegli la voce del rendiconto.');
    if (!form.amountCents) return setError('Scrivi l’importo.');
    setBusy(true);
    setError('');
    const err = await onSave({ ...form, amountCents: form.amountCents, editionId: form.editionId === NONE ? null : form.editionId });
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={row ? row.description : 'Nuovo movimento'}
        description={row?.voidedAt ? `Annullato: ${row.voidReason ?? ''}` : undefined}
        footer={
          readOnly ? (
            <Button variant="secondary" onClick={onClose}>
              Chiudi
            </Button>
          ) : (
            <>
              {onVoid && (
                <Button variant="ghost" icon={Ban} onClick={onVoid} className="mr-auto">
                  Annulla movimento
                </Button>
              )}
              <Button variant="secondary" onClick={onClose}>
                Chiudi
              </Button>
              <Button onClick={submit} loading={busy}>
                Salva movimento
              </Button>
            </>
          )
        }
      >
        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Data" required>
              <Input type="date" value={form.entryDate} onChange={(e) => set({ entryDate: e.target.value })} />
            </Field>
            <Field label="Importo" required>
              <MoneyInput value={form.amountCents} onValueChange={(amountCents) => set({ amountCents })} />
            </Field>
          </div>
          <Field label="Voce del rendiconto" required>
            <Select value={form.line || undefined} onValueChange={(line) => set({ line })} options={LINE_OPTIONS} disabled={readOnly} />
          </Field>
          <Field label="Descrizione" required>
            <Input value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="Es. contributo del Comune per Zuccaland" />
          </Field>
          <Field label={transfer ? 'Da' : 'Conto'} help={transfer ? `Il denaro va su: ${ACCOUNTS[form.account === 'cash' ? 'bank' : 'cash']}.` : 'Dove è entrato o da dove è uscito il denaro.'}>
            <Select value={form.account} onValueChange={(v) => set({ account: v as 'cash' | 'bank' })} options={Object.entries(ACCOUNTS).map(([value, label]) => ({ value, label }))} disabled={readOnly} />
          </Field>
          {!transfer && (
            <Field label="Evento" help="Facoltativo: serve per il rendiconto della singola raccolta fondi.">
              <Select value={form.editionId} onValueChange={(editionId) => set({ editionId })} options={[{ value: NONE, label: 'Nessuno' }, ...editions.map((e) => ({ value: e.id, label: e.title }))]} disabled={readOnly} />
            </Field>
          )}
          <Field label="Note">
            <Textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} rows={3} />
          </Field>
          {error && (
            <p role="alert" className="text-body text-danger">
              {error}
            </p>
          )}
        </fieldset>
      </SheetContent>
    </Sheet>
  );
}
