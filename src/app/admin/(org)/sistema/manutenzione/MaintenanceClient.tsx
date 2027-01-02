'use client';

import { useState } from 'react';
import { Button, Card, ConfirmDialog, PageHeader, toast } from '@/components/ui';
import type { InlinePhotoReport } from '@/server/domain/maintenance/inline-photos';
import { inlinePhotoReportAction, moveInlinePhotosAction } from './actions';
import { BoostCard } from './BoostCard';

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;

export function MaintenanceClient({ initial, boostUntil }: { initial: InlinePhotoReport; boostUntil: string | null }) {
  const [report, setReport] = useState(initial);
  const [running, setRunning] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [progress, setProgress] = useState<{ changed: number; uploaded: number } | null>(null);

  const refresh = async () => {
    const res = await inlinePhotoReportAction();
    if (res.ok && res.data) setReport(res.data);
    else if (!res.ok) toast.error(res.error);
  };

  const move = async () => {
    setConfirm(false);
    setRunning(true);
    let changed = 0;
    let uploaded = 0;
    try {
      // Un lotto per chiamata; al massimo 30 giri per non girare all'infinito se qualcosa si blocca.
      for (let i = 0; i < 30; i++) {
        const res = await moveInlinePhotosAction();
        if (!res.ok || !res.data) {
          toast.error(res.ok ? 'Risposta vuota dal server.' : res.error);
          break;
        }
        changed += res.data.changed;
        uploaded += res.data.uploaded;
        setProgress({ changed, uploaded });
        setReport(res.data.report);
        if (res.data.done) {
          toast.success(`Fatto: ${changed} campi aggiornati, ${uploaded} foto su Cloudinary.`);
          break;
        }
        if (res.data.changed === 0 && res.data.uploaded === 0) {
          toast.error('Nessun progresso: alcune foto non si possono spostare. Controlla l’elenco.');
          break;
        }
      }
    } finally {
      setRunning(false);
    }
  };

  const movable = report.columns.filter((c) => !c.protected);
  return (
    <>
      <PageHeader
        title="Manutenzione"
        subtitle="Consumo del database Neon: ore di calcolo, aggiornamento del sito pubblico e foto salvate nel database."
      />
      <BoostCard until={boostUntil} />
      <Card
        title="Foto nel database"
        description={
          movable.length
            ? `${report.movableRows} campi con foto, ${mb(report.totalBytes)} in totale. Spostarle su Cloudinary lascia nel database solo il link: le pagine restano uguali.`
            : 'Nessuna foto da spostare: il database contiene solo link.'
        }
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={refresh} disabled={running}>Ricontrolla</Button>
            {movable.length > 0 && (
              <Button onClick={() => setConfirm(true)} loading={running}>Sposta su Cloudinary</Button>
            )}
          </div>
        }
      >
        {report.columns.length > 0 && (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-fg-muted">
                <th className="py-1">Tabella e campo</th>
                <th className="py-1 text-right">Righe</th>
                <th className="py-1 text-right">Peso</th>
              </tr>
            </thead>
            <tbody>
              {report.columns.map((c) => (
                <tr key={`${c.table}.${c.column}`} className="border-t border-border">
                  <td className="py-1">
                    {c.table}.{c.column}
                    {c.protected && <span className="text-fg-muted"> (registro: non si tocca)</span>}
                  </td>
                  <td className="py-1 text-right tabular-nums">{c.rows}</td>
                  <td className="py-1 text-right tabular-nums">{mb(c.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {progress && (
          <p className="mt-3 text-sm text-fg-muted">
            Finora: {progress.changed} campi aggiornati, {progress.uploaded} foto caricate.
          </p>
        )}
      </Card>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Spostare le foto su Cloudinary?"
        description="Ogni foto viene caricata su Cloudinary (cartella pro-loco-gasperina/dal-database) e nel database resta il suo link. Le pagine del sito non cambiano. Può richiedere qualche minuto: tieni aperta questa pagina."
        confirmLabel="Sposta le foto"
        tone="primary"
        onConfirm={move}
      />
    </>
  );
}
