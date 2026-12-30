'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Card, IconButton } from '@/components/ui';

type M = { id: string; body: 'assembly' | 'board'; title: string; startsAt: string; status: string };
type O = { due: string; title: string };

const MONTHS = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const DAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const key = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const romeKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/** Mese a griglia: assemblee in blu, Consigli in verde, scadenze dello statuto in arancione. */
export function MonthGrid({ year, meetings, obligations }: { year: number; meetings: M[]; obligations: O[] }) {
  const now = new Date();
  const [month, setMonth] = useState(now.getFullYear() === year ? now.getMonth() : 0);
  const byDay = useMemo(() => {
    const map = new Map<string, { meetings: M[]; obligations: O[] }>();
    const get = (k: string) => map.get(k) ?? (map.set(k, { meetings: [], obligations: [] }), map.get(k)!);
    meetings.filter((m) => m.status !== 'cancelled').forEach((m) => get(romeKey(m.startsAt)).meetings.push(m));
    obligations.forEach((o) => get(o.due).obligations.push(o));
    return map;
  }, [meetings, obligations]);
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, i) => i - offset + 1);
  const todayKey = key(now.getFullYear(), now.getMonth(), now.getDate());

  return (
    <Card
      title={`${MONTHS[month]} ${year}`}
      actions={
        <div className="flex gap-1">
          <IconButton icon={ChevronLeft} label="Mese prima" variant="ghost" disabled={month === 0} onClick={() => setMonth(month - 1)} />
          <IconButton icon={ChevronRight} label="Mese dopo" variant="ghost" disabled={month === 11} onClick={() => setMonth(month + 1)} />
        </div>
      }
    >
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border border-border bg-border text-label">
        {DAYS.map((d) => (
          <div key={d} className="bg-surface-sunken px-2 py-1 text-center font-medium text-fg-muted">
            {d}
          </div>
        ))}
        {cells.map((d, i) => {
          if (d < 1 || d > days) return <div key={i} className="min-h-20 bg-surface-sunken/50" />;
          const k = key(year, month, d);
          const entry = byDay.get(k);
          return (
            <div key={i} className={`min-h-20 bg-surface p-1 ${k === todayKey ? 'ring-2 ring-inset ring-primary' : ''}`}>
              <div className="text-right text-fg-muted">{d}</div>
              <div className="flex flex-col gap-0.5">
                {entry?.meetings.map((m) => (
                  <Link key={m.id} href={`/admin/riunioni/${m.id}`} title={m.title} className={`truncate rounded px-1 text-caption font-medium ${m.body === 'assembly' ? 'bg-info-bg text-info' : 'bg-success-bg text-success'}`}>
                    {m.body === 'assembly' ? 'Assemblea' : 'Consiglio'}
                  </Link>
                ))}
                {entry?.obligations.map((o) => (
                  <span key={o.title} title={o.title} className="truncate rounded bg-warning-bg px-1 text-caption text-warning">
                    {o.title}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 flex flex-wrap gap-3 text-caption text-fg-muted">
        <span className="rounded bg-info-bg px-1 text-info">Assemblea</span>
        <span className="rounded bg-success-bg px-1 text-success">Consiglio</span>
        <span className="rounded bg-warning-bg px-1 text-warning">Scadenza</span>
      </p>
    </Card>
  );
}
