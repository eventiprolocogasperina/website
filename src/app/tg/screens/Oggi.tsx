'use client';

import { AlertTriangle, CalendarDays, Gavel, RefreshCw, Store } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatMoney } from '@/lib/money';
import type { TgEvent, TgToday } from '@/lib/telegram-app/types';
import { api } from '../telegram';
import { fmtDay, fmtTime, Icon, Occupancy, SectionTitle, useConfirmedAction } from '../ui';
import { Vendite } from './Vendite';

const STATUS: Record<string, string> = { published: 'Pubblicata', on_sale: 'In vendita', sold_out: 'Esaurita', live: 'In corso', suspended: 'Sospesa' };

/**
 * Oggi: l'edizione attiva con incassi, posti e casse. Nei giorni dell'evento diventa la "modalità evento"
 * (si aggiorna da sola ogni minuto, con scorte e problemi in cima). Senza eventi: le prossime date,
 * riunioni e scadenze.
 */
export function Oggi({ initial }: { initial: TgToday }) {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(() => new Date());
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<TgToday>('oggi'));
      setUpdatedAt(new Date());
    } catch {
      /* resta quello di prima */
    } finally {
      setLoading(false);
    }
  }, []);
  const eventDay = !!data.event?.eventDay;
  // Le edizioni in vendita hanno già la loro scheda.
  const others = data.otherEvents.filter((e) => !data.sales?.some((s) => s.slug === e.slug));
  useEffect(() => {
    if (!eventDay) return;
    const id = setInterval(refresh, 60_000);
    return () => clearInterval(id);
  }, [eventDay, refresh]);

  return (
    <>
      <div className="tg-top" style={{ padding: '4px 4px 8px' }}>
        <div>
          <div className="tg-hint">Ciao {data.me.name.split(' ')[0]}</div>
          <h1>{eventDay ? 'Modalità evento' : 'Oggi'}</h1>
        </div>
        <button type="button" className="tg-btn sec" onClick={refresh} disabled={loading} aria-label="Aggiorna">
          <RefreshCw size={16} aria-hidden className={loading ? 'animate-spin' : undefined} /> {fmtTime(updatedAt.toISOString())}
        </button>
      </div>

      {data.event ? <EventView e={data.event} onChange={refresh} /> : <p className="tg-hint" style={{ margin: '0 4px' }}>Nessuna edizione attiva in questo momento.</p>}

      <Vendite sales={data.sales ?? []} />

      {others.length > 0 && (
        <>
          <SectionTitle>Altre edizioni attive</SectionTitle>
          <div className="tg-card">
            {others.map((e) => (
              <div key={e.slug} className="tg-row">
                <div className="tg-grow">
                  <div className="tg-title">{e.title}</div>
                  <div className="tg-hint">{e.startsOn ? fmtDay(e.startsOn) : 'senza data'}</div>
                </div>
                <span className="tg-badge">{STATUS[e.status] ?? e.status}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {data.agenda.length > 0 && (
        <>
          <SectionTitle>In arrivo</SectionTitle>
          <div className="tg-card">
            {data.agenda.map((r) => (
              <div key={r.key} className="tg-row">
                <Icon color={r.kind === 'edition' ? '#1b4baa' : r.kind === 'meeting' ? '#7c3aed' : r.late ? '#d63a3a' : '#c98f10'}>
                  {r.kind === 'edition' ? <CalendarDays size={18} /> : r.kind === 'meeting' ? <Gavel size={18} /> : <AlertTriangle size={18} />}
                </Icon>
                <div className="tg-grow">
                  <div className={`tg-title${r.late ? ' tg-urgent' : ''}`}>{r.title}</div>
                  <div className="tg-hint">
                    {fmtDay(r.day)} · {r.detail}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function EventView({ e, onChange }: { e: TgEvent; onChange: () => void }) {
  const [run, busy] = useConfirmedAction();
  const seats = (sessionId: string, label: string, add: number) =>
    run(`${sessionId}-${add}`, `Aggiungere ${add} posti a “${label}”?`, () => api('posti', { json: { sessionId, add } }), `+${add} posti a ${label}`).then((r) => r && onChange());

  return (
    <>
      <div className={`tg-hero${e.eventDay ? ' live' : ''}`}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="tg-hint">{e.eventDay ? 'Si svolge oggi' : 'Edizione attiva'}</span>
          <span className={`tg-badge${e.eventDay ? ' live' : ''}`} style={e.eventDay ? undefined : { background: 'rgba(255,255,255,.2)', color: '#fff' }}>
            {e.eventDay ? '● LIVE' : (STATUS[e.status] ?? e.status)}
          </span>
        </div>
        <h2>{e.title}</h2>
        {e.money && (
          <>
            <div className="big">{formatMoney(e.eventDay ? e.money.onlineCents + e.money.cashCents : e.money.totalCents)}</div>
            <div className="tg-hint">{e.eventDay ? 'incassato oggi (online e cassa)' : `incasso totale · ${e.money.tickets} biglietti`}</div>
          </>
        )}
      </div>

      {e.problems.length > 0 && (
        <>
          <SectionTitle>Da sistemare</SectionTitle>
          <div className="tg-card">
            {e.problems.map((p) => (
              <div key={p} className="tg-row tg-urgent">
                <AlertTriangle size={18} aria-hidden />
                <div className="tg-grow">{p}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {(e.money || e.entries) && (
        <>
          <SectionTitle>Oggi</SectionTitle>
          <div className="tg-stats">
            {e.money && <Stat value={formatMoney(e.money.onlineCents)} label={`online · ${e.money.onlineOrders} ordini`} />}
            {e.money && <Stat value={formatMoney(e.money.cashCents)} label={e.money.cashByMethod.map((m) => `${m.label} ${formatMoney(m.cents)}`).join(' · ') || 'in cassa'} />}
            {e.entries && <Stat value={String(e.entries.today)} label={`ingressi oggi · ${e.entries.total} in tutto`} />}
            {e.money && !e.eventDay && <Stat value={formatMoney(e.money.totalCents)} label={`totale edizione · ${e.money.tickets} biglietti`} />}
          </div>
        </>
      )}

      {e.registers.length > 0 && (
        <>
          <SectionTitle>Casse aperte</SectionTitle>
          <div className="tg-card">
            {e.registers.map((r) => (
              <div key={`${r.name}-${r.openedAt}`} className="tg-row">
                <Icon color="#1f9d55">
                  <Store size={18} />
                </Icon>
                <div className="tg-grow">
                  <div className="tg-title">{r.name}</div>
                  <div className="tg-hint">
                    dalle {fmtTime(r.openedAt)} · {r.sales} vendite
                  </div>
                </div>
                {r.cents !== null && <b style={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoney(r.cents)}</b>}
              </div>
            ))}
          </div>
        </>
      )}

      {e.lowStock.length > 0 && (
        <>
          <SectionTitle>Scorte quasi finite</SectionTitle>
          <div className="tg-card">
            {e.lowStock.map((q) => (
              <div key={q.name} className="tg-row">
                <div className="tg-grow">
                  <div className="tg-title">{q.name}</div>
                  <Occupancy used={q.used} capacity={q.size} />
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {e.sessions.length > 0 && (
        <>
          <SectionTitle>Posti</SectionTitle>
          <div className="tg-card">
            {e.sessions.map((s) => (
              <div key={s.id} className="tg-row">
                <div className="tg-grow">
                  <div className="tg-title">
                    {s.label} {s.status !== 'open' && <span className="tg-badge">{s.status === 'closed' ? 'vendite chiuse' : s.status === 'sold_out' ? 'esaurita' : s.status}</span>}
                  </div>
                  <Occupancy used={s.used} capacity={s.capacity} />
                </div>
                {s.canEdit && s.capacity !== null && (
                  <button type="button" className="tg-btn sec" disabled={busy !== null} onClick={() => seats(s.id, s.label, 10)}>
                    +10
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="tg-stat">
      <div className="v">{value}</div>
      <div className="l">{label}</div>
    </div>
  );
}
