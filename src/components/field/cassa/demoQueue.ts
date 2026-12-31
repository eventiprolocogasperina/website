'use client';

import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_WAITING_PHRASES } from '@/modules/departments/module';
import type { Status, Ticket } from './DepartmentBoard';

/*
 * Eliminacode di prova (/cassa/prova): niente edizione, niente database. Lo stato vive nel browser
 * (localStorage) e le altre schede dello stesso computer lo ricevono con l'evento `storage`: si apre
 * la cassa in una scheda, il tablet in un'altra e il TV in una terza, e si parlano tra loro.
 */

const KEY = 'proloco-eliminacode-prova';

export type DemoState = { next: number; voice: boolean; tickets: Ticket[] };
const EMPTY: DemoState = { next: 1, voice: true, tickets: [] };

export const DEMO_PRODUCTS = [
  { name: 'Panino con salsiccia', department: 'Cucina' },
  { name: 'Patatine', department: 'Cucina' },
  { name: 'Arrosticini', department: 'Cucina' },
  { name: 'Bibita', department: null },
] as const;

function read(): DemoState {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as DemoState) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function useDemoQueue() {
  const [state, setState] = useState<DemoState>(EMPTY);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const sync = () => {
      setState(read());
      setLoaded(true);
    };
    sync();
    const onStorage = (e: StorageEvent) => e.key === KEY && sync();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const update = useCallback((fn: (s: DemoState) => DemoState) => {
    const next = fn(read());
    localStorage.setItem(KEY, JSON.stringify(next));
    setState(next);
  }, []);

  /** Una vendita: il numero lo dà la «cassa», come il contatore dell'edizione. Solo i prodotti con reparto vanno in coda. */
  const sell = useCallback(
    (lines: Array<{ name: string; quantity: number; department: string | null }>) => {
      let number = 0;
      update((s) => {
        number = s.next;
        const kitchen = lines.filter((l) => l.department);
        const ticket: Ticket = { orderId: crypto.randomUUID(), number, code: `PROVA-${number}`, at: new Date().toISOString(), status: 'pending', calledAt: null, lines: kitchen.map((l) => ({ name: l.name, quantity: l.quantity })) };
        return { ...s, next: s.next + 1, tickets: kitchen.length ? [...s.tickets, ticket] : s.tickets };
      });
      return number;
    },
    [update],
  );

  const move = useCallback(
    (t: Ticket, status: Status) =>
      update((s) => ({
        ...s,
        tickets: s.tickets.map((x) => (x.orderId === t.orderId ? { ...x, status, calledAt: status === 'ready' ? new Date().toISOString() : status === 'delivered' ? x.calledAt : null } : x)),
      })),
    [update],
  );

  const reset = useCallback(() => update((s) => ({ ...EMPTY, voice: s.voice })), [update]);
  const setOption = useCallback((patch: Partial<Pick<DemoState, 'voice'>>) => update((s) => ({ ...s, ...patch })), [update]);

  return { state, loaded, sell, move, reset, setOption };
}

/** I numeri chiamati come li restituisce /api/cassa/pronti, per lo schermo TV di prova. */
export function demoReady(state: DemoState) {
  const ready = state.tickets
    .filter((t) => t.status === 'ready' && t.calledAt && t.number !== null)
    .map((t) => ({ number: t.number!, department: 'Cucina', calledAt: t.calledAt! }))
    .sort((a, b) => a.calledAt.localeCompare(b.calledAt));
  return { title: 'Prova eliminacode', ready, sound: true, voice: state.voice, phrases: DEFAULT_WAITING_PHRASES.split('\n'), reload: [] as string[] };
}
