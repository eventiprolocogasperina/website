'use client';

import { Download, Hourglass, Mail, Phone } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ArchivedNotice } from '@/components/admin/edition/common';
import { Badge, type BadgeTone, Button, ButtonLink, Card, EmptyState, Select, Stat, Textarea, toast } from '@/components/ui';
import { formatDateTime } from '@/lib/dates';
import { updateWaitlistAction } from '@/app/admin/e/[edition]/m/[module]/actions';
import { WAITLIST_STATUS_LABELS, type WaitlistStatus } from '@/modules/waitlist/rules';
import type { WaitlistRow } from '@/modules/waitlist/server';

const TONES: Record<WaitlistStatus, BadgeTone> = { waiting: 'warning', contacted: 'info', purchased: 'success', removed: 'neutral' };
const ALL = '__tutti';
const ANY_DAY = '__qualsiasi';
const STATUS_OPTIONS = Object.entries(WAITLIST_STATUS_LABELS).map(([value, label]) => ({ value, label }));

function Entry({ r, edition, canEdit }: { r: WaitlistRow; edition: string; canEdit: boolean }) {
  const router = useRouter();
  const [note, setNote] = useState(r.staffNote ?? '');
  const [busy, setBusy] = useState(false);

  async function save(status: WaitlistStatus, staffNote = note) {
    setBusy(true);
    const res = await updateWaitlistAction(edition, { id: r.id, status, staffNote });
    setBusy(false);
    if (!res.ok) return toast.error(res.error);
    toast.success('Salvato');
    router.refresh();
  }

  return (
    <li className="flex flex-col gap-3 border-b border-border py-4 last:border-0 md:flex-row md:items-start md:gap-6">
      <div className="flex min-w-0 flex-1 gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-sunken font-semibold tabular-nums text-fg" title="Posizione in coda">
          {r.position ?? '–'}
        </span>
        <div className="min-w-0">
          <p className="font-medium text-fg">
            {r.name} <span className="text-muted">· {r.people === 1 ? '1 persona' : `${r.people} persone`}</span>
          </p>
          <p className="text-label text-muted">
            {r.sessionLabel ? `${r.sessionLabel} · ` : ''}iscritto il {formatDateTime(r.createdAt)}
            {r.contactedAt ? ` · contattato il ${formatDateTime(r.contactedAt)}` : ''}
          </p>
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-label">
            <a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1 text-primary hover:underline">
              <Phone size={14} aria-hidden /> {r.phone}
            </a>
            <a href={`mailto:${r.email}`} className="inline-flex items-center gap-1 text-primary hover:underline">
              <Mail size={14} aria-hidden /> {r.email}
            </a>
          </p>
          {r.message && <p className="mt-1 text-label text-fg">“{r.message}”</p>}
        </div>
      </div>
      <div className="flex w-full flex-col gap-2 md:w-72">
        {canEdit ? (
          <>
            <Select aria-label={`Stato di ${r.name}`} value={r.status} onValueChange={(v) => save(v as WaitlistStatus)} options={STATUS_OPTIONS} disabled={busy} />
            <Textarea aria-label="Nota interna" placeholder="Nota interna (es. richiamare dopo le 18)" rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            {note !== (r.staffNote ?? '') && (
              <Button size="sm" variant="secondary" onClick={() => save(r.status)} disabled={busy}>
                Salva nota
              </Button>
            )}
          </>
        ) : (
          <>
            <Badge tone={TONES[r.status]}>{WAITLIST_STATUS_LABELS[r.status]}</Badge>
            {r.staffNote && <p className="text-label text-muted">{r.staffNote}</p>}
          </>
        )}
      </div>
    </li>
  );
}

/** Elenco della lista d'attesa con filtri per data e stato, contatori ed esportazione CSV. */
export function WaitlistClient({ edition, rows, canEdit, archived }: { edition: string; rows: WaitlistRow[]; canEdit: boolean; archived: boolean }) {
  const [day, setDay] = useState(ALL);
  const [status, setStatus] = useState<string>('open');
  const days = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of rows) if (r.sessionLabel) map.set(r.sessionId ?? ANY_DAY, r.sessionLabel);
    return [...map].map(([value, label]) => ({ value, label }));
  }, [rows]);
  const shown = rows.filter(
    (r) => (day === ALL || (r.sessionId ?? ANY_DAY) === day) && (status === ALL || (status === 'open' ? r.status === 'waiting' || r.status === 'contacted' : r.status === status)),
  );
  const waiting = rows.filter((r) => r.status === 'waiting' || r.status === 'contacted');

  if (!rows.length)
    return (
      <EmptyState
        icon={Hourglass}
        title="Nessuno in lista d’attesa"
        description="Quando l’edizione o una data è esaurita, la pagina d’acquisto mostra il modulo per mettersi in lista. Le iscrizioni compaiono qui."
      />
    );

  return (
    <div className="flex flex-col gap-4">
      {archived && <ArchivedNotice />}
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="In coda" value={waiting.length} help="In attesa o già contattati" />
        <Stat label="Persone in coda" value={waiting.reduce((n, r) => n + r.people, 0)} />
        <Stat label="Hanno preso il posto" value={rows.filter((r) => r.status === 'purchased').length} />
      </div>
      <Card
        title="Iscritti"
        actions={
          <ButtonLink href={`/admin/e/${edition}/lista-attesa/esporta`} prefetch={false} variant="secondary" size="sm" icon={Download}>
            Scarica CSV
          </ButtonLink>
        }
      >
        <div className={`mb-2 grid gap-3 ${days.length ? 'sm:grid-cols-2' : ''}`}>
          {days.length > 0 && <Select aria-label="Data" value={day} onValueChange={setDay} options={[{ value: ALL, label: 'Tutte le date' }, ...days]} />}
          <Select
            aria-label="Stato"
            value={status}
            onValueChange={setStatus}
            options={[{ value: 'open', label: 'Ancora in coda' }, { value: ALL, label: 'Tutti gli stati' }, ...STATUS_OPTIONS]}
          />
        </div>
        {shown.length ? (
          <ul>
            {shown.map((r) => (
              <Entry key={`${r.id}-${r.status}-${r.staffNote ?? ''}`} r={r} edition={edition} canEdit={canEdit} />
            ))}
          </ul>
        ) : (
          <p className="py-6 text-center text-label text-muted">Nessuna iscrizione con questi filtri.</p>
        )}
      </Card>
    </div>
  );
}
