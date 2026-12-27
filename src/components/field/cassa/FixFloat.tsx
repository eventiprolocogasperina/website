'use client';

import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErrorState, Skeleton } from '@/components/ui';
import { CassaError, cassaFetch, type SessionInfo } from '@/lib/cash/types';
import { formatMoney } from '@/lib/money';
import type { ApiFn } from './api';
import { BigButton, MoneyKeypad } from './Keypad';

/**
 * Correzione del fondo cassa a turno aperto, per chi ha sbagliato a scriverlo all'apertura. Le vendite
 * non cambiano: cambia solo il contante atteso alla chiusura. La correzione resta nel registro attività.
 */
export function FixFloat({ api, sessionId, onBack }: { api: ApiFn; sessionId: string; onBack: () => void }) {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [loadError, setLoadError] = useState('');
  const [floatCents, setFloatCents] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ from: number; to: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await cassaFetch<SessionInfo>(api(`sessions/${sessionId}`));
      setInfo(s);
      setFloatCents(s.openingFloatCents);
      setLoadError('');
    } catch (e) {
      setLoadError((e as CassaError).message);
    }
  }, [api, sessionId]);

  useEffect(() => {
    load();
  }, [load]);

  if (loadError) return <ErrorState message={loadError} onRetry={load} />;
  if (!info) return <Skeleton className="mx-auto h-96 w-full max-w-sm rounded-xl" />;

  if (done) {
    return (
      <div className="mx-auto w-full max-w-sm text-center">
        <p className="text-body text-muted">Fondo cassa corretto</p>
        <p className="mt-1 text-title font-semibold tabular-nums">
          {formatMoney(done.from)} → {formatMoney(done.to)}
        </p>
        <BigButton className="mt-5" onClick={onBack}>
          Torna alla vendita
        </BigButton>
      </div>
    );
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const r = await cassaFetch<{ openingFloatCents: number }>(api(`sessions/${sessionId}`), { method: 'PATCH', body: JSON.stringify({ openingFloatCents: floatCents }) });
      setDone({ from: info!.openingFloatCents, to: r.openingFloatCents });
    } catch (e) {
      setError((e as CassaError).message);
    } finally {
      setBusy(false);
    }
  }

  const unchanged = floatCents === info.openingFloatCents;
  return (
    <div className="mx-auto w-full max-w-sm">
      <button type="button" onClick={onBack} className="mb-2 flex min-h-11 items-center gap-1 text-body text-muted">
        <ArrowLeft size={18} aria-hidden /> Torna alla vendita
      </button>
      <h2 className="text-title font-semibold">Correggi il fondo cassa</h2>
      <p className="mt-1 mb-4 text-body text-muted">
        All’apertura di {info.registerName} è stato scritto {formatMoney(info.openingFloatCents)}. Scrivi il fondo giusto: le vendite non cambiano, cambia solo il contante atteso alla chiusura.
      </p>
      <MoneyKeypad value={floatCents} onChange={setFloatCents} label="Fondo cassa corretto" />
      {error && (
        <p role="alert" className="mt-3 text-body text-danger">
          {error}
        </p>
      )}
      <BigButton className="mt-4" onClick={save} disabled={busy || unchanged}>
        {busy ? 'Salvataggio…' : unchanged ? 'Scrivi il fondo giusto' : `Correggi in ${formatMoney(floatCents)}`}
      </BigButton>
    </div>
  );
}
