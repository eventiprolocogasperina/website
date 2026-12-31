'use client';

import { ExternalLink, FlaskConical, Minus, Plus, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { cn, focusRing } from '@/components/ui';
import { BoardView } from './DepartmentBoard';
import { DEMO_PRODUCTS, demoReady, useDemoQueue } from './demoQueue';
import { ReadyScreen } from './ReadyScreen';

type View = 'tutto' | 'cassa' | 'tablet' | 'tv';

const banner = (
  <p className="flex items-center gap-2 text-label font-semibold text-warning">
    <FlaskConical size={16} aria-hidden /> Prova: nessun ordine vero, niente viene salvato sul sito.
  </p>
);

/**
 * Eliminacode di prova: cassa → tablet del reparto → TV, tutto nel browser. «Tutto» mostra le tre
 * parti affiancate; ogni parte si apre anche da sola in un'altra scheda e resta sincronizzata.
 */
export function DemoQueue({ view }: { view: View }) {
  const demo = useDemoQueue();
  const ready = useMemo(() => demoReady(demo.state), [demo.state]);

  const cassa = <DemoCassa demo={demo} />;
  const tablet = (
    <BoardView department="Cucina" tickets={demo.state.tickets} simple={demo.state.simple} online error={null} onMove={demo.move} notice={banner} />
  );
  const tv = demo.loaded ? <ReadyScreen slug="prova" initial={ready} tvKey={null} demo={ready} /> : null;

  if (view === 'cassa') return <div className="ui-root min-h-dvh bg-bg p-4 text-fg">{cassa}</div>;
  if (view === 'tablet') return tablet;
  if (view === 'tv') return tv;

  return (
    <div className="ui-root min-h-dvh bg-bg text-fg">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
        <div>
          <h1 className="text-title font-semibold">Prova dell’eliminacode</h1>
          {banner}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-h-11 items-center gap-2 text-body">
            <input type="checkbox" checked={demo.state.simple} onChange={(e) => demo.setOption({ simple: e.target.checked })} className="h-5 w-5" /> Eliminacode semplice
          </label>
          <label className="flex min-h-11 items-center gap-2 text-body">
            <input type="checkbox" checked={demo.state.voice} onChange={(e) => demo.setOption({ voice: e.target.checked })} className="h-5 w-5" /> Voce sul TV
          </label>
          {(['cassa', 'tablet', 'tv'] as const).map((v) => (
            <a key={v} href={`/cassa/prova?vista=${v}`} target="_blank" rel="noreferrer" className={cn('flex min-h-11 items-center gap-1 rounded-xl border border-border px-3 text-body', focusRing)}>
              <ExternalLink size={16} aria-hidden /> {v === 'tv' ? 'TV' : v === 'cassa' ? 'Cassa' : 'Tablet'} in una scheda
            </a>
          ))}
          <button type="button" onClick={demo.reset} className={cn('flex min-h-11 items-center gap-1 rounded-xl border border-border px-3 text-body', focusRing)}>
            <RotateCcw size={16} aria-hidden /> Ricomincia da 1
          </button>
        </div>
      </header>
      <div className="grid gap-4 p-4 xl:grid-cols-[1fr_2fr]">
        <section aria-label="Cassa" className="rounded-xl border border-border bg-surface p-4">
          {cassa}
        </section>
        <section aria-label="TV" className="overflow-hidden rounded-xl border border-border">
          <div className="h-[32rem] overflow-auto [&>div]:min-h-full">{tv}</div>
        </section>
      </div>
      <section aria-label="Tablet del reparto" className="mx-4 mb-4 overflow-hidden rounded-xl border border-border">
        {tablet}
      </section>
    </div>
  );
}

function DemoCassa({ demo }: { demo: ReturnType<typeof useDemoQueue> }) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [last, setLast] = useState<number | null>(null);
  const count = Object.values(cart).reduce((a, b) => a + b, 0);

  const set = (name: string, d: number) => setCart((c) => ({ ...c, [name]: Math.max(0, (c[name] ?? 0) + d) }));
  const lines = (c: Record<string, number>) => DEMO_PRODUCTS.filter((p) => (c[p.name] ?? 0) > 0).map((p) => ({ name: p.name, quantity: c[p.name]!, department: p.department }));

  function checkout() {
    if (!count) return;
    setLast(demo.sell(lines(cart)));
    setCart({});
  }

  function three() {
    const orders: Array<Record<string, number>> = [{ 'Panino con salsiccia': 2 }, { Patatine: 1, Bibita: 2 }, { Arrosticini: 10, 'Panino con salsiccia': 1 }];
    let n = null as number | null;
    for (const o of orders) n = demo.sell(lines(o));
    setLast(n);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between">
        <h2 className="text-section font-semibold">Cassa</h2>
        <p className="text-body text-muted">
          Prossimo numero <strong className="tabular-nums text-fg">{demo.state.next}</strong>
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {DEMO_PRODUCTS.map((p) => (
          <li key={p.name} className="flex items-center justify-between gap-2 rounded-xl border border-border p-2">
            <span className="text-body">
              {p.name}
              {!p.department && <span className="block text-caption text-muted">non va in coda (niente reparto)</span>}
            </span>
            <span className="flex items-center gap-2">
              <button type="button" aria-label={`Togli ${p.name}`} onClick={() => set(p.name, -1)} className={cn('flex h-11 w-11 items-center justify-center rounded-xl border border-border', focusRing)}>
                <Minus size={18} aria-hidden />
              </button>
              <span className="w-6 text-center tabular-nums">{cart[p.name] ?? 0}</span>
              <button type="button" aria-label={`Aggiungi ${p.name}`} onClick={() => set(p.name, 1)} className={cn('flex h-11 w-11 items-center justify-center rounded-xl border border-border', focusRing)}>
                <Plus size={18} aria-hidden />
              </button>
            </span>
          </li>
        ))}
      </ul>
      <button type="button" disabled={!count} onClick={checkout} className={cn('min-h-14 rounded-xl bg-primary text-section font-semibold text-primary-fg disabled:opacity-50', focusRing)}>
        Incassa
      </button>
      <button type="button" onClick={three} className={cn('min-h-11 rounded-xl border border-border text-body', focusRing)}>
        Vendi 3 ordini di prova
      </button>
      {last !== null && (
        <p className="rounded-xl bg-success-bg p-3 text-center text-success" role="status">
          Ultimo scontrino: numero <strong className="text-[2rem] tabular-nums">{last}</strong>
        </p>
      )}
    </div>
  );
}
