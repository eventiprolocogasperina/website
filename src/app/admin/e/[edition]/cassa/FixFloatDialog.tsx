'use client';

import { useState } from 'react';
import { Button, Dialog, DialogClose, DialogContent, Field, MoneyInput, Textarea, toast } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { correctOpeningFloatAction } from './actions';
import type { AdminSession } from './types';

/**
 * Correzione del fondo cassa di un turno dall'admin. A turno chiuso atteso e differenza della Z si
 * spostano dello stesso importo (il contato e il numero Z restano); serve sempre il motivo.
 */
export function FixFloatDialog({ edition, session, onClose }: { edition: string; session: AdminSession; onClose: () => void }) {
  const [cents, setCents] = useState<number | null>(session.openingFloatCents);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const closed = !!session.closedAt;
  const changed = cents !== null && cents !== session.openingFloatCents;
  const newDiff = closed && changed && session.differenceCents !== null ? session.differenceCents - (cents! - session.openingFloatCents) : null;

  const save = async () => {
    if (cents === null) return toast.error('Scrivi il fondo cassa.');
    setBusy(true);
    const res = await correctOpeningFloatAction(edition, session.id, cents, reason);
    setBusy(false);
    if (!res.ok) return toast.error(res.error);
    toast.success(`Fondo di ${session.registerName} corretto in ${formatMoney(cents)}.`);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        size="sm"
        title={`Correggi il fondo di ${session.registerName}`}
        description={
          closed
            ? `Turno già chiuso (Z n. ${session.zReportNumber ?? '—'}): cambiano il contante atteso e la differenza, il contato resta quello.`
            : 'Turno aperto: cambia il contante atteso alla chiusura.'
        }
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary">Annulla</Button>
            </DialogClose>
            <Button onClick={save} loading={busy} disabled={!changed || (closed && reason.trim().length < 3)}>
              Correggi il fondo
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-body text-muted">Scritto all’apertura: {formatMoney(session.openingFloatCents)}</p>
          <Field label="Fondo cassa giusto">
            <MoneyInput value={cents} onValueChange={setCents} inputMode="decimal" autoFocus />
          </Field>
          {newDiff !== null && (
            <p className="text-body">
              Differenza della Z: {formatMoney(session.differenceCents!)} → <span className="font-semibold">{formatMoney(newDiff)}</span>
            </p>
          )}
          <Field label={closed ? 'Motivo (obbligatorio)' : 'Motivo (facoltativo)'}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Es. all’apertura ho scritto 500 invece di 50" />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}
