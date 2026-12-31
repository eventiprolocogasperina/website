'use client';

import { useEffect, useRef } from 'react';

/** Ogni quanto lo schermo dice «sono vivo» (stesso valore di HEARTBEAT_MS sul server). */
const HEARTBEAT_MS = 5 * 60_000;

/** Id stabile di questo schermo in questo browser, per tipo e nome (es. «reparto:Cucina»). */
export function screenId(key: string): string {
  const storageKey = `proloco-schermo:${key}`;
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && /^[0-9a-f-]{36}$/i.test(saved)) return saved;
    const id = crypto.randomUUID();
    localStorage.setItem(storageKey, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

type Options = {
  /** Indirizzo a cui mandare il segnale. null = non mandarlo (es. pagina aperta senza chiave). */
  url: string | null;
  id: string | null;
  kind: 'cassa' | 'reparto' | 'pronti';
  label: string;
  /** Lo stato da raccontare. Quando cambia `important` il segnale parte subito, fuori turno. */
  state: Record<string, unknown>;
  important: string;
  /** Campi in più nel corpo (la chiave del TV). */
  extra?: Record<string, unknown>;
  /** L'admin ha chiesto di ricaricare lo schermo. */
  onReload: () => void;
  /** Edizione conclusa: lo schermo si scollega (e il segnale smette). */
  onClosed?: () => void;
};

/**
 * Segnale «sono vivo» degli schermi dell'eliminacode (§12.2): all'apertura, ogni 5 minuti, quando
 * torna la rete, quando lo schermo torna visibile e quando cambia qualcosa di importante.
 */
export function useHeartbeat({ url, id, kind, label, state, important, extra, onReload, onClosed }: Options) {
  const latest = useRef({ state, label, extra, onReload, onClosed });
  useEffect(() => {
    latest.current = { state, label, extra, onReload, onClosed };
  });
  const booted = useRef(false);

  const send = async () => {
    if (!url || !id) return;
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (!online) return;
    const boot = !booted.current;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, kind, label: latest.current.label, boot, state: { ...latest.current.state, online, visible: document.visibilityState === 'visible' }, ...latest.current.extra }),
        cache: 'no-store',
      });
      if (!res.ok) return;
      booted.current = true;
      const body = (await res.json().catch(() => ({}))) as { reload?: boolean; closed?: boolean };
      if (body.closed) return latest.current.onClosed?.();
      if (body.reload && !boot) latest.current.onReload();
    } catch {
      // senza rete: riprova al prossimo giro o quando torna la rete
    }
  };
  const sendRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    sendRef.current = send;
  });

  useEffect(() => {
    if (!url || !id) return;
    const send = () => void sendRef.current();
    send();
    const timer = setInterval(send, HEARTBEAT_MS);
    const onVisible = () => document.visibilityState === 'visible' && send();
    window.addEventListener('online', send);
    window.addEventListener('offline', send);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', send);
      window.removeEventListener('offline', send);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [url, id]);

  // Fuori turno quando cambia qualcosa che l'admin deve sapere subito (audio, rete, cassa scelta…).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void sendRef.current();
  }, [important]);
}
