'use client';

import { ChefHat, ExternalLink, Monitor, RefreshCw, Store, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { screensOff } from '@/lib/cash/screens';
import { Badge, Button, ButtonLink, Card, EmptyState, ErrorState, Skeleton, Stat, toast } from '@/components/ui';
import type { CashAdminData } from './types';

type Health = 'ok' | 'late' | 'silent';
type Screen = {
  id: string;
  kind: 'cassa' | 'reparto' | 'pronti';
  label: string;
  lastSeenAt: string;
  health: Health;
  reloadPending: boolean;
  state: { online?: boolean; visible?: boolean; register?: string; pending?: number; failed?: number; department?: string; waiting?: number; lastCalled?: number | null; showing?: number | null; audio?: boolean; wakeLock?: boolean };
};
type Overview = {
  now: string;
  shiftOpen: boolean;
  lastIssued: number | null;
  readyScreen: boolean;
  departments: Array<{ name: string; lastCalled: number | null; waiting: number; oldestWaitingSince: string | null; avgWaitSeconds: number | null }>;
  screens: Screen[];
};

/** La pagina si aggiorna da sola ogni 15 secondi, solo mentre è aperta e visibile. */
const REFRESH_MS = 15_000;

const HEALTH: Record<Health, { tone: 'success' | 'warning' | 'danger'; label: string }> = {
  ok: { tone: 'success', label: 'Attivo' },
  late: { tone: 'warning', label: 'Segnale in ritardo' },
  silent: { tone: 'danger', label: 'Non risponde' },
};
const KIND = { cassa: { icon: Store, label: 'Cassa' }, reparto: { icon: ChefHat, label: 'Tablet del reparto' }, pronti: { icon: Monitor, label: 'TV Pronti' } } as const;

function ago(iso: string, now: string): string {
  const s = Math.max(0, Math.round((new Date(now).getTime() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'ora';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min fa`;
  return `${Math.floor(m / 60)} h ${m % 60} min fa`;
}

function waitedFor(iso: string, now: string): string {
  const m = Math.floor((new Date(now).getTime() - new Date(iso).getTime()) / 60_000);
  return m < 1 ? '< 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const minutes = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`);

/**
 * Cassa › Schermi (§12.2): a che punto è la coda (dagli ordini, in tempo reale) e lo stato di ogni
 * schermo dell'eliminacode (dal segnale «sono vivo» che mandano ogni 5 minuti).
 */
export function ScreensTab({ data }: { data: CashAdminData }) {
  const { edition } = data;
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const url = `/api/admin/cassa/${edition.slug}/schermi`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Errore');
      setOverview(body);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [url]);

  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function act(id: string, action: 'reload' | 'forget') {
    setBusy(id);
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Errore');
      toast.success(action === 'reload' ? 'Lo schermo si ricaricherà appena lo legge.' : 'Schermo tolto dall’elenco.');
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (error && !overview) return <ErrorState message={error} onRetry={load} />;
  if (!overview) return <Skeleton className="mt-4 h-64 rounded-xl" />;

  const tvUrl = data.prontiKey ? `/cassa/pronti/${edition.slug}?tv=${data.prontiKey}` : null;

  return (
    <div className="flex flex-col gap-4 pt-4">
      <Card title="A che punto è la coda" description={overview.shiftOpen ? 'Cassa aperta. Si aggiorna da sola ogni 15 secondi.' : 'Nessuna cassa aperta in questo momento.'}>
        <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Ultimo numero della cassa" value={overview.lastIssued ?? '—'} help="nelle ultime 12 ore" />
          {overview.departments.length === 0 && <p className="text-body text-muted sm:col-span-3">Nessuna comanda di reparto nelle ultime 12 ore.</p>}
        </div>
        {overview.departments.length > 0 && (
          <ul className="grid gap-3 px-4 pb-4 md:grid-cols-2">
            {overview.departments.map((d) => (
              <li key={d.name} className="rounded-xl border border-border p-4">
                <h3 className="mb-3 text-section font-semibold">{d.name}</h3>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Stat label="Chiamato" value={d.lastCalled ?? '—'} />
                  <Stat label="Ricevuti, da fare" value={d.waiting} />
                  <Stat label="Il primo aspetta da" value={d.oldestWaitingSince ? waitedFor(d.oldestWaitingSince, overview.now) : '—'} />
                  <Stat label="Attesa media" value={d.avgWaitSeconds !== null ? minutes(d.avgWaitSeconds) : '—'} help="ultima ora" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Schermi" description="Ogni schermo manda un segnale ogni 5 minuti: giallo dopo 6 minuti di silenzio, rosso dopo 11.">
        {overview.screens.length === 0 ? (
          screensOff(data.edition.status) ? (
            <EmptyState icon={Monitor} title="Edizione conclusa: schermi scollegati" description="Cassa, tablet e TV di questa edizione si sono scollegati quando l’hai dichiarata conclusa e non si ricollegano." />
          ) : (
            <EmptyState icon={Monitor} title="Nessuno schermo collegato" description="Apri la cassa, il tablet del reparto o il TV dai link qui sotto: compaiono qui appena si accendono." />
          )
        ) : (
          <ul className="grid gap-3 p-4 md:grid-cols-2 lg:grid-cols-3">
            {overview.screens.map((s) => {
              const k = KIND[s.kind];
              const h = HEALTH[s.health];
              return (
                <li key={s.id} className="flex flex-col gap-2 rounded-xl border border-border p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <k.icon size={20} aria-hidden className="text-muted" />
                      <div>
                        <p className="text-caption text-muted">{k.label}</p>
                        <h3 className="text-section font-semibold">{s.label}</h3>
                      </div>
                    </div>
                    <Badge tone={h.tone} dot>
                      {h.label}
                    </Badge>
                  </div>
                  <p className="text-label text-muted">Ultimo segnale {ago(s.lastSeenAt, overview.now)}</p>
                  <ScreenDetails screen={s} />
                  <div className="mt-auto flex flex-wrap gap-2 pt-2">
                    <Button size="sm" variant="secondary" icon={RefreshCw} loading={busy === s.id} disabled={s.reloadPending} onClick={() => act(s.id, 'reload')}>
                      {s.reloadPending ? 'Ricarica in arrivo' : 'Ricarica'}
                    </Button>
                    {s.health === 'silent' && (
                      <Button size="sm" variant="ghost" icon={Trash2} disabled={busy === s.id} onClick={() => act(s.id, 'forget')}>
                        Togli
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Apri gli schermi" description="Il TV va aperto da questo link: la stessa pagina aperta da un cliente sul telefono mostra i numeri ma non compare qui.">
        <div className="flex flex-wrap gap-2 p-4">
          {data.departments.map((d) => (
            <ButtonLink key={d.name} href={`/cassa/reparto/${encodeURIComponent(d.name)}?edizione=${edition.slug}`} target="_blank" variant="secondary" icon={ExternalLink}>
              Tablet {d.name}
            </ButtonLink>
          ))}
          <ButtonLink href="/cassa/prova" target="_blank" variant="ghost" icon={ExternalLink}>
            Prova senza edizione
          </ButtonLink>
          {overview.readyScreen && tvUrl ? (
            <ButtonLink href={tvUrl} target="_blank" variant="secondary" icon={Monitor}>
              TV Pronti
            </ButtonLink>
          ) : (
            <p className="text-body text-muted">Lo schermo Pronti è spento: accendilo in Impostazioni › Moduli › Reparti.</p>
          )}
        </div>
      </Card>
    </div>
  );
}

function ScreenDetails({ screen: s }: { screen: Screen }) {
  const st = s.state;
  const lines: string[] = [];
  if (st.online === false) lines.push('Senza rete all’ultimo segnale');
  if (s.kind === 'cassa') {
    lines.push(st.register ? `Su ${st.register}` : 'Nessuna cassa scelta');
    if (st.pending) lines.push(`${st.pending} vendite offline da inviare`);
    if (st.failed) lines.push(`${st.failed} vendite rifiutate da controllare`);
  }
  if (s.kind === 'reparto') {
    lines.push(`${st.waiting ?? 0} ricevuti · ultimo chiamato ${st.lastCalled ?? '—'}`);
  }
  if (s.kind === 'pronti') {
    lines.push(st.showing != null ? `Mostra il ${st.showing}` : 'Nessun numero a schermo');
    lines.push(st.audio ? 'Audio attivo' : 'Audio spento: tocca «Avvia lo schermo» sul TV');
    if (st.wakeLock === false) lines.push('Lo schermo potrebbe spegnersi da solo');
  }
  if (st.visible === false) lines.push('Pagina in secondo piano');
  return (
    <ul className="text-body">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}
