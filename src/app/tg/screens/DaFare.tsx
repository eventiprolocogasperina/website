'use client';

import { CheckCircle2, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { TgTodo } from '@/lib/telegram-app/types';
import { api, openExternal } from '../telegram';
import { fmtDay, Occupancy, SectionTitle, Skeleton, useConfirmedAction } from '../ui';

/**
 * Da fare: le voci della campanella dell'admin, e per alcune l'azione diretta (ammettere un socio,
 * segnare una quota pagata in contanti, aggiungere posti), sempre con una conferma.
 */
export function DaFare({ onCount }: { onCount: (n: number) => void }) {
  const [data, setData] = useState<TgTodo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, busy] = useConfirmedAction();

  const load = useCallback(async () => {
    try {
      const d = await api<TgTodo>('da-fare');
      setData(d);
      onCount(d.items.length + d.applications.length + d.fullSessions.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Errore');
    }
  }, [onCount]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p className="tg-hint">{error}</p>;
  if (!data) return <Skeleton rows={4} />;
  const empty = !data.items.length && !data.applications.length && !data.feesDue.length && !data.fullSessions.length;
  const after = (r: unknown) => r && load();

  return (
    <>
      <div className="tg-top" style={{ padding: '4px 4px 8px' }}>
        <h1>Da fare</h1>
      </div>
      {empty && (
        <div className="tg-card tg-empty">
          <CheckCircle2 size={32} aria-hidden style={{ color: 'var(--ok)' }} />
          <p>Niente da fare. Ottimo lavoro.</p>
        </div>
      )}

      {data.applications.length > 0 && (
        <>
          <SectionTitle>Domande d’iscrizione</SectionTitle>
          <div className="tg-card">
            {data.applications.map((m) => (
              <div key={m.id} className="tg-row">
                <div className="tg-grow">
                  <div className="tg-title">{m.name}</div>
                  <div className="tg-hint">
                    domanda del {fmtDay(m.appliedAt)}
                    {m.minor ? ' · minorenne' : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="tg-btn"
                  disabled={busy !== null}
                  onClick={() =>
                    run(`a-${m.id}`, `Ammettere ${m.name} come socio? Va fatto dopo la delibera del Consiglio direttivo. Riceverà l’email di benvenuto con il numero di tessera.`, () => api<{ number: number }>('ammetti', { json: { id: m.id, notify: true } }), (r) => `${m.name} ammesso: tessera n. ${r.number}`).then(after)
                  }
                >
                  Ammetti
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {data.feesDue.length > 0 && (
        <>
          <SectionTitle right={data.feesDueTotal > data.feesDue.length ? <span>{data.feesDueTotal} in tutto</span> : undefined}>Quote {data.feeYear} da incassare</SectionTitle>
          <div className="tg-card">
            {data.feesDue.map((m) => (
              <div key={m.id} className="tg-row">
                <div className="tg-grow">
                  <div className="tg-title">{m.name}</div>
                  <div className="tg-hint">{m.status === 'awaiting_payment' ? 'domanda in attesa della quota' : m.number ? `socio n. ${m.number} · da rinnovare` : 'da rinnovare'}</div>
                </div>
                <button
                  type="button"
                  className="tg-btn sec"
                  disabled={busy !== null}
                  onClick={() => run(`f-${m.id}`, `Segnare la quota ${data.feeYear} di ${m.name} come pagata in contanti?`, () => api('quota', { json: { memberId: m.id, year: data.feeYear } }), `Quota di ${m.name} registrata`).then(after)}
                >
                  Contanti
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {data.fullSessions.length > 0 && (
        <>
          <SectionTitle>Date quasi piene</SectionTitle>
          <div className="tg-card">
            {data.fullSessions.map((s, i) => (
              <div key={s.id} className="tg-pad" style={i ? { borderTop: '1px solid var(--sep)' } : undefined}>
                <div className="tg-title">
                  {s.label} <span className="tg-hint">· {s.edition}</span>
                </div>
                <Occupancy used={s.used} capacity={s.capacity} />
                <div className="tg-btns" style={{ marginTop: 10 }}>
                  {[10, 20].map((n) => (
                    <button key={n} type="button" className="tg-btn sec" disabled={busy !== null} onClick={() => run(`s-${s.id}-${n}`, `Aggiungere ${n} posti a “${s.label}”?`, () => api('posti', { json: { sessionId: s.id, add: n } }), `+${n} posti a ${s.label}`).then(after)}>
                      +{n} posti
                    </button>
                  ))}
                  {s.status === 'open' ? (
                    <button type="button" className="tg-btn danger" disabled={busy !== null} onClick={() => run(`c-${s.id}`, `Chiudere le vendite di “${s.label}”, online e in cassa?`, () => api('posti', { json: { sessionId: s.id, status: 'closed' } }), `Vendite chiuse: ${s.label}`).then(after)}>
                      Chiudi vendite
                    </button>
                  ) : (
                    <button type="button" className="tg-btn sec" disabled={busy !== null} onClick={() => run(`o-${s.id}`, `Riaprire le vendite di “${s.label}”?`, () => api('posti', { json: { sessionId: s.id, status: 'open' } }), `Di nuovo in vendita: ${s.label}`).then(after)}>
                      Riapri
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {data.items.length > 0 && (
        <>
          <SectionTitle>Nell’admin</SectionTitle>
          <div className="tg-card">
            {data.items.map((i) => (
              <button key={i.key} type="button" className="tg-row tg-link-row" onClick={() => openExternal(`${window.location.origin}${i.href}`)}>
                <div className={`tg-grow${i.urgent ? ' tg-urgent' : ''}`}>{i.text}</div>
                <ChevronRight size={18} aria-hidden style={{ color: 'var(--hint)' }} />
              </button>
            ))}
          </div>
          <p className="tg-hint" style={{ margin: '8px 4px' }}>
            Si aprono nel browser: serve l’accesso all’admin.
          </p>
        </>
      )}
    </>
  );
}
