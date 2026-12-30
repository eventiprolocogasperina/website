'use client';

import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { confirmAsk, haptic } from './telegram';

type Toast = { text: string; error?: boolean } | null;
const ToastContext = createContext<(text: string, error?: boolean) => void>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<Toast>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((text: string, error = false) => {
    setToast({ text, error });
    haptic(error ? 'error' : 'success');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), error ? 5000 : 3000);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        <div className={`tg-toast${toast.error ? ' err' : ''}`} role="status" aria-live="polite">
          {toast.text}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/**
 * Azione che cambia dati: chiede sempre conferma (popup di Telegram), poi esegue e mostra l'esito.
 * Restituisce [esegui, chiave dell'azione in corso].
 */
export function useConfirmedAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(key: string, question: string | null, fn: () => Promise<T>, done: string | ((r: T) => string)): Promise<T | null> => {
      if (question && !(await confirmAsk(question))) return null;
      setBusy(key);
      try {
        const r = await fn();
        toast(typeof done === 'function' ? done(r) : done);
        return r;
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Operazione non riuscita.', true);
        return null;
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return [run, busy] as const;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="tg-section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
      <span>{children}</span>
      {right}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Caricamento">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="tg-skel" />
      ))}
    </div>
  );
}

export function Icon({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="tg-icon" style={{ background: color }} aria-hidden>
      {children}
    </span>
  );
}

export function Occupancy({ used, capacity }: { used: number; capacity: number | null }) {
  if (!capacity) return <div className="tg-hint">{used} venduti · senza limite</div>;
  const pct = Math.min(100, Math.round((used / capacity) * 100));
  return (
    <>
      <div className="tg-hint">
        {used}/{capacity} · {Math.max(0, capacity - used) === 0 ? 'pieno' : `liberi ${capacity - used}`}
      </div>
      <div className={`tg-bar${pct >= 100 ? ' full' : pct >= 80 ? ' warn' : ''}`}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </>
  );
}

const time = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
const dayShort = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', weekday: 'short', day: 'numeric', month: 'short' });
export const fmtTime = (iso: string) => time.format(new Date(iso));
/** "YYYY-MM-DD" (giorno a Roma) o ISO → "lun 5 gen". */
export const fmtDay = (d: string) => dayShort.format(new Date(d.length === 10 ? `${d}T12:00:00Z` : d));
