'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, toast } from '@/components/ui';
import { formatDateTime } from '@/lib/dates';
import { refreshPublicSiteAction, setBoostAction } from './actions';

const DAYS = [1, 3, 7, 14, 30] as const;

/**
 * Modalità boost e aggiornamento a mano del sito pubblico. Di base il sito legge il database il meno
 * possibile (Neon gratuito: 100 ore di calcolo al mese); durante vendite ed eventi si accende il boost.
 */
export function BoostCard({ until }: { until: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<{ ok: boolean; error?: string }>, done: string) => {
    setBusy(key);
    try {
      const res = await fn();
      if (res.ok) {
        toast.success(done);
        router.refresh();
      } else toast.error(res.error ?? 'Operazione non riuscita.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Card
        title="Modalità boost"
        description={
          until
            ? `Accesa fino a ${formatDateTime(until)}: il sito rilegge i dati ogni ora e menu e avvisi ogni 5 minuti, come prima del risparmio.`
            : 'Spenta (risparmio): il sito pubblico rilegge il database solo dopo un salvataggio, dal pulsante qui sotto o una volta al giorno. Accendila durante vendite ed eventi.'
        }
        actions={
          until ? (
            <Button variant="secondary" loading={busy === 'off'} disabled={!!busy} onClick={() => run('off', () => setBoostAction(0), 'Boost spento.')}>
              Spegni
            </Button>
          ) : null
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-fg-muted">{until ? 'Prolunga da adesso per' : 'Accendi per'}</span>
          {DAYS.map((d) => (
            <Button key={d} size="sm" variant={until ? 'secondary' : 'primary'} loading={busy === `d${d}`} disabled={!!busy} onClick={() => run(`d${d}`, () => setBoostAction(d), `Boost acceso per ${d === 1 ? '1 giorno' : `${d} giorni`}.`)}>
              {d === 1 ? '1 giorno' : `${d} giorni`}
            </Button>
          ))}
        </div>
        <p className="mt-3 text-sm text-fg-muted">
          Senza boost il database resta spento quasi sempre e si sveglia solo quando serve (acquisti, cassa, admin): è così che restiamo nel piano gratuito di Neon. Il boost si spegne da solo alla scadenza.
        </p>
      </Card>
      <Card
        title="Aggiorna il sito pubblico"
        description="Ogni salvataggio dall'admin aggiorna già il sito. Usalo se hai cambiato dati in altro modo (es. direttamente nel database) o se una pagina mostra ancora la versione vecchia."
        actions={
          <Button variant="secondary" loading={busy === 'refresh'} disabled={!!busy} onClick={() => run('refresh', () => refreshPublicSiteAction(), 'Sito aggiornato: la prossima visita legge i dati nuovi.')}>
            Aggiorna ora
          </Button>
        }
      />
    </>
  );
}
