'use client';

import { ChevronDown, Ticket } from 'lucide-react';
import { useState } from 'react';
import { formatMoney } from '@/lib/money';
import type { TgSale } from '@/lib/telegram-app/types';
import { haptic } from '../telegram';
import { fmtDay, Icon, Occupancy, SectionTitle } from '../ui';

const STATUS: Record<string, string> = {
  on_sale: 'In vendita',
  sold_out: 'Esaurita',
  live: 'In corso',
};

/** "In vendita": biglietti, incasso e andamento di ogni edizione aperta. Tocca una scheda per i dettagli. */
export function Vendite({ sales }: { sales: TgSale[] }) {
  const [open, setOpen] = useState<string | null>(sales.length === 1 ? sales[0].slug : null);
  if (!sales.length) return null;
  return (
    <>
      <SectionTitle>In vendita</SectionTitle>
      {sales.map((s) => (
        <SaleCard
          key={s.slug}
          s={s}
          open={open === s.slug}
          onToggle={() => {
            haptic('tap');
            setOpen(open === s.slug ? null : s.slug);
          }}
        />
      ))}
    </>
  );
}

function trend(week: TgSale['week']) {
  if (!week.previous) return week.tickets ? 'nuove vendite' : 'nessuna vendita';
  const pct = Math.round(((week.tickets - week.previous) / week.previous) * 100);
  return `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% sui 7 giorni prima (${week.previous})`;
}

function SaleCard({ s, open, onToggle }: { s: TgSale; open: boolean; onToggle: () => void }) {
  const max = Math.max(1, ...s.days);
  const tickets = s.products.filter((p) => p.kind === 'ticket');
  const others = s.products.filter((p) => p.kind !== 'ticket');
  const fullest = s.sessions.filter((x) => x.capacity && x.status !== 'closed').sort((a, b) => b.used / b.capacity! - a.used / a.capacity!)[0];
  return (
    <div className="tg-card tg-sale">
      <button type="button" className="tg-row tg-sale-head" onClick={onToggle} aria-expanded={open}>
        <Icon color="#1b4baa">
          <Ticket size={18} />
        </Icon>
        <div className="tg-grow">
          <div className="tg-title">{s.title}</div>
          <div className="tg-hint">
            {STATUS[s.status] ?? s.status}
            {s.startsOn ? ` · dal ${fmtDay(s.startsOn)}` : ''}
          </div>
        </div>
        <ChevronDown
          size={18}
          aria-hidden
          style={{
            transform: open ? 'rotate(180deg)' : undefined,
            transition: 'transform .2s',
          }}
        />
      </button>

      <div className="tg-pad">
        <div className="tg-sale-nums">
          <div>
            <div className="v">
              {s.tickets}
              {s.capacity ? <small>/{s.capacity}</small> : null}
            </div>
            <div className="l">biglietti</div>
          </div>
          <div>
            <div className="v">{formatMoney(s.cents)}</div>
            <div className="l">{s.orders} ordini</div>
          </div>
          <div>
            <div className="v">+{s.today.tickets}</div>
            <div className="l">oggi · {formatMoney(s.today.cents)}</div>
          </div>
        </div>
        {s.capacity ? (
          <div className={`tg-bar${s.tickets >= s.capacity ? ' full' : s.tickets / s.capacity >= 0.8 ? ' warn' : ''}`} aria-label={`Occupati ${s.tickets} su ${s.capacity}`}>
            <span
              style={{
                width: `${Math.min(100, Math.round((s.tickets / s.capacity) * 100))}%`,
              }}
            />
          </div>
        ) : null}
        {s.days.some((n) => n > 0) && (
          <div className="tg-spark" role="img" aria-label={`Biglietti al giorno negli ultimi 14 giorni: ${s.days.join(', ')}`}>
            {s.days.map((n, i) => (
              <span
                key={i}
                className={i === s.days.length - 1 ? 'today' : undefined}
                style={{
                  height: `${Math.max(4, Math.round((n / max) * 100))}%`,
                }}
                title={String(n)}
              />
            ))}
          </div>
        )}
        <div className="tg-hint">
          Ultimi 7 giorni: <b>{s.week.tickets}</b> biglietti · {trend(s.week)}
        </div>
      </div>

      {open && (
        <div className="tg-pad tg-sale-more">
          <div className="tg-stats">
            <div className="tg-stat">
              <div className="v">{formatMoney(s.onlineCents)}</div>
              <div className="l">online, link e admin</div>
            </div>
            <div className="tg-stat">
              <div className="v">{formatMoney(s.posCents)}</div>
              <div className="l">in cassa</div>
            </div>
          </div>
          {s.pending > 0 && <div className="tg-hint">{s.pending === 1 ? '1 ordine' : `${s.pending} ordini`} in attesa di pagamento (link o da pagare all’evento)</div>}
          {fullest && (
            <div className="tg-hint">
              Data più vicina al tutto esaurito: <b>{fullest.label}</b> ({fullest.used}/{fullest.capacity})
            </div>
          )}

          {tickets.length > 0 && <List title="Biglietti per tipo" rows={tickets} />}
          {others.length > 0 && <List title="Altri prodotti" rows={others} />}

          {s.sessions.length > 0 && (
            <>
              <div className="tg-sub">Posti per data</div>
              {s.sessions.map((x) => (
                <div key={x.id} style={{ marginBottom: 8 }}>
                  <div className="tg-title" style={{ fontSize: 14 }}>
                    {x.label} {x.status !== 'open' && <span className="tg-badge">{x.status === 'closed' ? 'chiusa' : x.status === 'sold_out' ? 'esaurita' : x.status === 'postponed' ? 'rinviata' : x.status}</span>}
                  </div>
                  <Occupancy used={x.used} capacity={x.capacity} />
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function List({ title, rows }: { title: string; rows: TgSale['products'] }) {
  return (
    <>
      <div className="tg-sub">{title}</div>
      {rows.map((p) => (
        <div key={p.name} className="tg-line">
          <span className="tg-grow">{p.name}</span>
          <b>{p.quantity}</b>
          <span className="tg-hint" style={{ minWidth: 72, textAlign: 'right' }}>
            {formatMoney(p.cents)}
          </span>
        </div>
      ))}
    </>
  );
}
