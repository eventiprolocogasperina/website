'use client';

import { ChefHat, Megaphone, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn, EmptyState, ErrorState, focusRing, ForbiddenState, Skeleton } from '@/components/ui';
import { FieldGate, type FieldSession } from '@/components/field/FieldGate';
import { CassaError, cassaFetch } from '@/lib/cash/types';
import { makeApi } from './api';
import { Shell } from './CassaApp';
import { screenId, useHeartbeat } from './useHeartbeat';

export type Status = 'pending' | 'preparing' | 'ready' | 'delivered';

export type Ticket = TicketT;
type TicketT = { orderId: string; number: number | null; code: string; at: string; status: Status; calledAt: string | null; lines: Array<{ name: string; quantity: number }> };

/** Quanti aspettano e l'ultimo numero chiamato, per l'intestazione e il segnale «sono vivo». */
export function queueStats(tickets: Ticket[] | null): { waiting: number; lastCalled: number | null } {
  const list = tickets ?? [];
  const called = list.filter((t) => t.calledAt && t.number !== null && (t.status === 'ready' || t.status === 'delivered'));
  called.sort((a, b) => (a.calledAt! < b.calledAt! ? 1 : -1));
  return { waiting: list.filter((t) => t.status === 'pending' || t.status === 'preparing').length, lastCalled: called[0]?.number ?? null };
}

type Column = { id: string; label: string; statuses: Status[]; next?: Status; action?: string; recall?: boolean };

/** Quattro colonne della cucina; «Pronta» chiama il numero sul TV. */
const FULL: Column[] = [
  { id: 'pending', label: 'Da preparare', statuses: ['pending'], next: 'preparing', action: 'Inizia' },
  { id: 'preparing', label: 'In preparazione', statuses: ['preparing'], next: 'ready', action: 'Pronta, chiama' },
  { id: 'ready', label: 'Chiamate', statuses: ['ready'], next: 'delivered', action: 'Consegnata', recall: true },
  { id: 'delivered', label: 'Consegnate', statuses: ['delivered'] },
];
/** Eliminacode semplice: in attesa → chiamati → consegnati. */
const SIMPLE: Column[] = [
  { id: 'waiting', label: 'In attesa', statuses: ['pending', 'preparing'], next: 'ready', action: 'Chiama' },
  { id: 'ready', label: 'Chiamati', statuses: ['ready'], next: 'delivered', action: 'Consegnato', recall: true },
  { id: 'delivered', label: 'Consegnati', statuses: ['delivered'] },
];
const PREV: Record<'full' | 'simple', Partial<Record<Status, Status>>> = {
  full: { preparing: 'pending', ready: 'preparing', delivered: 'ready' },
  simple: { ready: 'pending', delivered: 'ready' },
};
/** Nei primi secondi dopo l'apertura un «Ricarica» è quello appena eseguito. */
const RELOAD_GRACE_MS = 15_000;

/**
 * Schermo del reparto ed eliminacode (§12.2): comande da preparare → in preparazione → chiamate →
 * consegnate, oppure (eliminacode semplice) in attesa → chiamati → consegnati. «Pronta»/«Chiama» fa
 * comparire il numero sul TV Pronti, «Richiama» lo fa suonare di nuovo.
 */
export function DepartmentBoard({ department, adminEdition }: { department: string; adminEdition: string | null }) {
  return (
    <FieldGate kind="pos" posHref="/cassa" allowLegacyCode={false}>
      {(session) => <Board session={session} department={department} adminEdition={session.device ? null : adminEdition} />}
    </FieldGate>
  );
}

function Board({ session, department, adminEdition }: { session: FieldSession; department: string; adminEdition: string | null }) {
  const api = useMemo(() => makeApi(adminEdition), [adminEdition]);
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [simple, setSimple] = useState(false);
  const [error, setError] = useState<{ message: string; forbidden: boolean } | null>(null);
  const [online, setOnline] = useState(true);
  const [id] = useState(() => (typeof window === 'undefined' ? null : screenId(`reparto:${session.device?.edition ?? adminEdition}:${department}`)));
  const mountedAt = useRef(0);
  useEffect(() => {
    mountedAt.current = Date.now();
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await cassaFetch<{ tickets: Ticket[]; simpleQueue?: boolean }>(api('reparto', { reparto: department }));
      setTickets(data.tickets);
      setSimple(!!data.simpleQueue);
      setError(null);
    } catch (e) {
      const err = e as CassaError;
      setError({ message: err.message, forbidden: err.status === 403 });
    }
  }, [api, department]);

  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);

  const { waiting, lastCalled } = queueStats(tickets);

  useHeartbeat({
    url: api('schermi'),
    id,
    kind: 'reparto',
    label: session.device ? `${department} · ${session.device.name}` : `${department} · da computer`,
    state: { department, waiting, lastCalled, simple },
    important: `${online}|${simple}|${tickets !== null}|${lastCalled}`,
    onReload: () => location.reload(),
  });

  useEffect(() => {
    load();
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(api('stream', { reparto: department, ...(id ? { schermo: id } : {}) }));
    es.addEventListener('reload', () => {
      if (Date.now() - mountedAt.current > RELOAD_GRACE_MS) location.reload();
    });
    es.addEventListener('tickets', (ev) => {
      try {
        setTickets(JSON.parse((ev as MessageEvent).data) as Ticket[]);
      } catch {
        // si aspetta il prossimo aggiornamento
      }
    });
    return () => es.close();
  }, [api, department, load, id]);

  if (!session.device && !adminEdition) {
    return (
      <Shell>
        <EmptyState icon={ChefHat} title="Apri lo schermo dall’admin dell’edizione" description="Sui tablet della cucina serve un dispositivo di cassa abbinato." />
      </Shell>
    );
  }
  if (error?.forbidden) return <Shell><ForbiddenState /></Shell>;
  if (error && !tickets) return <Shell><ErrorState message={error.message} onRetry={load} /></Shell>;

  async function move(t: Ticket, status: Status) {
    const calledAt = status === 'ready' ? new Date().toISOString() : status === 'delivered' ? t.calledAt : null;
    setTickets((all) => all?.map((x) => (x.orderId === t.orderId ? { ...x, status, calledAt } : x)) ?? null);
    try {
      await cassaFetch(api('reparto'), { method: 'POST', body: JSON.stringify({ orderId: t.orderId, department, status }) });
    } catch (e) {
      setError({ message: (e as CassaError).message, forbidden: false });
      load();
    }
  }

  return <BoardView department={department} tickets={tickets} simple={simple} online={online} error={error?.message ?? null} onMove={move} />;
}

/** Le colonne del reparto, senza rete né database: la usano il tablet vero e la pagina di prova. */
export function BoardView({ department, tickets, simple, online, error, onMove, notice }: { department: string; tickets: Ticket[] | null; simple: boolean; online: boolean; error: string | null; onMove: (t: Ticket, status: Status) => void; notice?: React.ReactNode }) {
  const columns = simple ? SIMPLE : FULL;
  const [tab, setTab] = useState<string>(columns[0]!.id);
  const current = columns.some((c) => c.id === tab) ? tab : columns[0]!.id;
  const { waiting, lastCalled } = queueStats(tickets);
  const move = onMove;
  return (
    <div className="ui-root min-h-dvh bg-bg text-fg">
      <header className="sticky top-0 z-10 border-b border-border bg-surface px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-title font-semibold">Reparto {department}</h1>
          <p className="text-body text-muted">
            {waiting === 1 ? '1 in attesa' : `${waiting} in attesa`}
            {lastCalled !== null && (
              <>
                {' · ultimo chiamato '}
                <strong className="tabular-nums text-fg">{lastCalled}</strong>
              </>
            )}
          </p>
        </div>
        {!online && <p role="alert" className="text-label text-danger">Senza rete: le comande nuove e le chiamate arrivano quando torna.</p>}
        {error && <p role="alert" className="text-label text-danger">{error}</p>}
        {notice}
      </header>
      <div className="flex gap-2 overflow-x-auto px-4 pt-3 md:hidden" role="tablist" aria-label="Colonne">
        {columns.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={current === c.id} onClick={() => setTab(c.id)} className={cn('min-h-11 shrink-0 rounded-full border px-4 text-body', current === c.id ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface', focusRing)}>
            {c.label} ({tickets?.filter((t) => c.statuses.includes(t.status)).length ?? 0})
          </button>
        ))}
      </div>
      <main className={cn('grid gap-3 p-4', simple ? 'md:grid-cols-3' : 'md:grid-cols-4')}>
        {columns.map((c) => {
          const list = (tickets ?? []).filter((t) => c.statuses.includes(t.status));
          // Le chiamate più recenti in alto; le consegnate solo le ultime 8.
          const shown = c.id === 'delivered' ? list.slice(-8).reverse() : c.recall ? [...list].sort((a, b) => ((a.calledAt ?? '') < (b.calledAt ?? '') ? 1 : -1)) : list;
          return (
            <section key={c.id} aria-label={c.label} className={cn('flex-col gap-2', current === c.id ? 'flex' : 'hidden md:flex')}>
              <h2 className="hidden text-section font-semibold md:block">
                {c.label} <span className="text-muted">({list.length})</span>
              </h2>
              {!tickets ? (
                <Skeleton className="h-28 rounded-xl" />
              ) : shown.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-center text-body text-muted">Nessuna comanda</p>
              ) : (
                shown.map((t) => (
                  <article key={t.orderId} className={cn('rounded-xl border bg-surface p-3', c.id === 'ready' ? 'border-success' : 'border-border')}>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[2rem] leading-none font-black tabular-nums">{t.number ?? t.code}</span>
                      <span className="text-label text-muted">{new Date(t.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <ul className="mt-2 text-section">
                      {t.lines.map((l, i) => (
                        <li key={i}>
                          <strong className="tabular-nums">{l.quantity}×</strong> {l.name}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex gap-2">
                      {PREV[simple ? 'simple' : 'full'][t.status] && (
                        <button type="button" onClick={() => move(t, PREV[simple ? 'simple' : 'full'][t.status]!)} aria-label="Torna indietro" className={cn('flex h-14 w-14 items-center justify-center rounded-xl border border-border', focusRing)}>
                          <Undo2 size={20} aria-hidden />
                        </button>
                      )}
                      {c.recall && (
                        <button type="button" onClick={() => move(t, 'ready')} className={cn('flex min-h-14 items-center gap-1 rounded-xl border border-border px-3 text-body font-semibold', focusRing)}>
                          <Megaphone size={18} aria-hidden /> Richiama
                        </button>
                      )}
                      {c.next && (
                        <button type="button" onClick={() => move(t, c.next!)} className={cn('min-h-14 flex-1 rounded-xl bg-primary text-section font-semibold text-primary-fg', focusRing)}>
                          {c.action}
                        </button>
                      )}
                    </div>
                  </article>
                ))
              )}
            </section>
          );
        })}
      </main>
    </div>
  );
}
