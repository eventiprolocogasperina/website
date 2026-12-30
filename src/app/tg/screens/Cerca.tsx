'use client';

import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '@/lib/money';
import { MEMBER_STATUS_LABELS, type MemberStatus } from '@/lib/soci/rules';
import type { TgPerms, TgSearch } from '@/lib/telegram-app/types';
import { api } from '../telegram';
import { fmtDay, SectionTitle, Skeleton, useConfirmedAction } from '../ui';

const ORDER_STATUS: Record<string, { label: string; tone: string }> = {
  paid: { label: 'pagato', tone: 'ok' },
  partially_refunded: { label: 'rimborsato in parte', tone: 'warn' },
  refunded: { label: 'rimborsato', tone: '' },
  pending: { label: 'in attesa', tone: 'warn' },
  cancelled: { label: 'annullato', tone: 'danger' },
  expired: { label: 'scaduto', tone: '' },
  draft: { label: 'bozza', tone: '' },
};
const CHANNEL: Record<string, string> = { online: 'online', pos: 'cassa', paylink: 'link di pagamento', invite: 'invito', admin: 'admin' };

/** Cerca un ordine (codice, email, telefono, nome) o un socio, per rimandare i biglietti o controllare la quota. */
export function Cerca({ perms }: { perms: TgPerms }) {
  const [q, setQ] = useState('');
  const [data, setData] = useState<TgSearch | null>(null);
  const [loading, setLoading] = useState(false);
  const [run, busy] = useConfirmedAction();
  const seq = useRef(0);

  const search = async (text: string) => {
    const id = ++seq.current;
    if (text.trim().length < 2) {
      setData(null);
      return;
    }
    setLoading(true);
    try {
      const d = await api<TgSearch>(`cerca?q=${encodeURIComponent(text.trim())}`);
      if (id === seq.current) setData(d);
    } catch {
      if (id === seq.current) setData(null);
    } finally {
      if (id === seq.current) setLoading(false);
    }
  };
  useEffect(() => {
    const t = setTimeout(() => search(q), 400);
    return () => clearTimeout(t);
  }, [q]);

  const what = [perms.orders && 'ordini', perms.members && 'soci'].filter(Boolean).join(' e ');
  if (!what) return <p className="tg-hint">Il tuo utente dell’admin non può cercare ordini né soci.</p>;

  return (
    <>
      <div className="tg-top" style={{ padding: '4px 4px 8px' }}>
        <h1>Cerca</h1>
      </div>
      <input className="tg-search" type="search" inputMode="search" autoFocus placeholder={perms.orders ? 'Codice, email, telefono o nome' : 'Nome, email o numero di tessera'} value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Cerca ${what}`} />
      <p className="tg-hint" style={{ margin: '6px 4px 0' }}>
        Cerca tra {what}.
      </p>

      {loading && !data && (
        <div style={{ marginTop: 12 }}>
          <Skeleton rows={2} />
        </div>
      )}

      {data && data.orders.length > 0 && (
        <>
          <SectionTitle right={data.ordersTotal > data.orders.length ? <span>{data.ordersTotal} in tutto</span> : undefined}>Ordini</SectionTitle>
          <div className="tg-card">
            {data.orders.map((o) => {
              const st = ORDER_STATUS[o.status] ?? { label: o.status, tone: '' };
              return (
                <div key={o.id} className="tg-pad" style={{ borderTop: '1px solid var(--sep)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <b style={{ fontVariantNumeric: 'tabular-nums' }}>{o.code}</b>
                    <span className={`tg-badge ${st.tone}`}>{st.label}</span>
                  </div>
                  {o.name && <div className="tg-title">{o.name}</div>}
                  <div className="tg-hint">
                    {o.edition}
                    {o.session ? ` · ${o.session}` : ''}
                  </div>
                  <div className="tg-hint">
                    {formatMoney(o.totalCents)} · {CHANNEL[o.channel] ?? o.channel} · {fmtDay(o.createdAt)} · {o.tickets ? `${o.checkedIn}/${o.tickets} entrati` : 'nessun biglietto'}
                  </div>
                  {o.canResend && (
                    <button type="button" className="tg-btn sec" style={{ marginTop: 8 }} disabled={busy !== null} onClick={() => run(`r-${o.id}`, `Rimandare i biglietti dell’ordine ${o.code} all’email del cliente?`, () => api('rimanda', { json: { orderId: o.id } }), `Biglietti di ${o.code} rimandati`)}>
                      Rimanda i biglietti
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {data && data.members.length > 0 && (
        <>
          <SectionTitle>Soci</SectionTitle>
          <div className="tg-card">
            {data.members.map((m) => {
              const canRecord = !m.paidCurrentYear && ['admitted', 'awaiting_payment', 'applied'].includes(m.status);
              return (
                <div key={m.id} className="tg-pad" style={{ borderTop: '1px solid var(--sep)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span className="tg-title">
                      {m.name}
                      {m.number ? <span className="tg-hint"> · n. {m.number}</span> : null}
                    </span>
                    <span className={`tg-badge ${m.paidCurrentYear ? 'ok' : m.status === 'admitted' ? 'warn' : ''}`}>{m.paidCurrentYear ? `quota ${data.feeYear} ok` : m.status === 'admitted' ? `quota ${data.feeYear} da pagare` : (MEMBER_STATUS_LABELS[m.status as MemberStatus] ?? m.status)}</span>
                  </div>
                  <div className="tg-hint">
                    {MEMBER_STATUS_LABELS[m.status as MemberStatus] ?? m.status} · {m.email}
                  </div>
                  <div className="tg-hint">Quote pagate: {m.paidYears.length ? m.paidYears.join(', ') : 'nessuna'}</div>
                  {canRecord && (
                    <button
                      type="button"
                      className="tg-btn sec"
                      style={{ marginTop: 8 }}
                      disabled={busy !== null}
                      onClick={() => run(`f-${m.id}`, `Segnare la quota ${data.feeYear} di ${m.name} come pagata in contanti?`, () => api('quota', { json: { memberId: m.id, year: data.feeYear } }), `Quota di ${m.name} registrata`).then((r) => r && search(q))}
                    >
                      Quota {data.feeYear} pagata in contanti
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {data && !loading && data.orders.length === 0 && data.members.length === 0 && <div className="tg-empty">Nessun risultato per “{q.trim()}”.</div>}
    </>
  );
}
