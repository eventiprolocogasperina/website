import { CalendarDays, Plus } from 'lucide-react';
import Link from 'next/link';
import { AdminPage } from '@/components/admin/shell/AdminPage';
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from '@/components/ui';
import { formatDate, formatDateTime, romeDateKey } from '@/lib/dates';
import { BODY_LABELS, deadlineState, convocationDeadline } from '@/lib/riunioni/statuto';
import { getAdminCtx } from '@/server/auth/context';
import { pageDenied } from '@/server/auth/guard';
import { getCalendar } from '@/server/domain/riunioni';
import { MonthGrid } from './MonthGrid';

export const metadata = { title: 'Riunioni' };

const STATUS = { proposed: ['Proposta', 'neutral'], convened: ['Convocata', 'info'], held: ['Tenuta', 'success'], cancelled: ['Annullata', 'danger'] } as const;
const SEND = {
  ok: ['Avviso da inviare entro', 'neutral'],
  soon: ['Avviso da inviare entro', 'warning'],
  today: ['Avviso da inviare oggi', 'warning'],
  late: ['Termine superato il', 'danger'],
  sent_ok: ['Avviso inviato nei termini', 'success'],
  sent_late: ['Avviso inviato in ritardo', 'danger'],
} as const;

/** Calendario delle riunioni di assemblea e Consiglio, con le scadenze dello statuto. */
export default async function Page({ searchParams }: { searchParams: Promise<{ anno?: string }> }) {
  const denied = await pageDenied('members.manage');
  if (denied) return denied;
  const ctx = (await getAdminCtx())!;
  const now = new Date();
  const asked = Number((await searchParams).anno);
  const year = Number.isInteger(asked) && asked > 2000 && asked < 2100 ? asked : now.getFullYear() + (now.getMonth() === 11 ? 1 : 0);
  const data = await getCalendar(ctx, year);
  const today = romeDateKey(now);
  const upcoming = data.meetings.filter((m) => romeDateKey(m.startsAt) >= today).reverse();
  const past = data.meetings.filter((m) => romeDateKey(m.startsAt) < today);

  return (
    <AdminPage>
      <PageHeader
        title="Riunioni"
        subtitle="Assemblee dei soci e Consigli direttivi: proposte, ordine del giorno, convocazioni e verbali. Le scadenze vengono dallo statuto, con l’articolo accanto."
        secondaryActions={
          <ButtonLink variant="secondary" href="/admin/riunioni/impostazioni">
            Modello e mandato
          </ButtonLink>
        }
        primaryAction={
          <ButtonLink icon={Plus} href="/admin/riunioni/nuova">
            Proponi una riunione
          </ButtonLink>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-4">
          <MonthGrid year={year} meetings={data.meetings.map((m) => ({ id: m.id, body: m.body, title: m.title, startsAt: m.startsAt, status: m.status }))} obligations={data.obligations.map((o) => ({ due: o.due, title: o.title }))} />

          <Card title="In arrivo" description="Dalla più vicina.">
            {upcoming.length === 0 ? (
              <EmptyState icon={CalendarDays} title="Nessuna riunione in calendario" description="Proponi una riunione: il gestionale calcola entro quando inviare l’avviso e suggerisce i punti che lo statuto rende necessari." />
            ) : (
              <ul className="divide-y divide-border">
                {upcoming.map((m) => {
                  const st = deadlineState(convocationDeadline(m.body, new Date(m.startsAt), { urgent: m.urgent }), now, m.convenedAt ? new Date(m.convenedAt) : null);
                  const [label, tone] = SEND[st];
                  return (
                    <li key={m.id} className="py-3">
                      <Link href={`/admin/riunioni/${m.id}`} className="flex flex-wrap items-center justify-between gap-2 hover:underline">
                        <span>
                          <span className="font-medium">{m.title}</span>
                          <span className="block text-label text-fg-muted">
                            {BODY_LABELS[m.body]} · {formatDateTime(m.startsAt)}
                            {m.location ? ` · ${m.location}` : ''} · {m.agendaCount} punti
                          </span>
                        </span>
                        <span className="flex flex-wrap gap-1">
                          <Badge tone={STATUS[m.status][1]}>{STATUS[m.status][0]}</Badge>
                          {m.status !== 'cancelled' && (
                            <Badge tone={tone}>
                              {label}
                              {st === 'ok' || st === 'soon' || st === 'late' ? ` ${formatDate(m.sendBy, 'short')}` : ''} ({m.article})
                            </Badge>
                          )}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {past.length > 0 && (
            <Card title="Passate" description="Con lo stato del verbale.">
              <ul className="divide-y divide-border">
                {past.slice(0, 30).map((m) => (
                  <li key={m.id} className="py-2">
                    <Link href={`/admin/riunioni/${m.id}`} className="flex flex-wrap items-center justify-between gap-2 hover:underline">
                      <span>
                        <span className="font-medium">{m.title}</span>
                        <span className="block text-label text-fg-muted">
                          {BODY_LABELS[m.body]} · {formatDateTime(m.startsAt)}
                        </span>
                      </span>
                      {m.status === 'cancelled' ? (
                        <Badge tone="danger">Annullata</Badge>
                      ) : m.minutesApproved ? (
                        <Badge tone="success">Verbale approvato</Badge>
                      ) : m.hasMinutes ? (
                        <Badge tone="warning">Verbale in bozza</Badge>
                      ) : (
                        <Badge tone="warning">Verbale da scrivere</Badge>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <Card
          title={`Scadenze ${year}`}
          description={
            <span className="flex gap-3">
              <Link href={`/admin/riunioni?anno=${year - 1}`} className="text-primary">
                ← {year - 1}
              </Link>
              <Link href={`/admin/riunioni?anno=${year + 1}`} className="text-primary">
                {year + 1} →
              </Link>
            </span>
          }
        >
          <ul className="flex flex-col gap-3">
            {data.obligations.map((o) => (
              <li key={o.key} className={o.done ? 'opacity-60' : ''}>
                <p className="text-label font-semibold">
                  {formatDate(o.due, 'short')} · {o.title}
                </p>
                <p className="text-label text-fg-muted">{o.detail}</p>
                <p className="mt-0.5 flex flex-wrap gap-1">
                  <Badge tone={o.source === 'legge' ? 'info' : o.source === 'suggerimento' ? 'neutral' : 'primary'}>{o.source === 'legge' ? `Legge · ${o.article}` : o.source === 'suggerimento' ? `Suggerito · ${o.article}` : `Statuto · ${o.article}`}</Badge>
                  {o.done && <Badge tone="success">In calendario</Badge>}
                </p>
              </li>
            ))}
          </ul>
          {!data.boardElectedOn && (
            <p className="mt-4 text-label text-fg-muted">
              Per la scadenza del mandato del Consiglio (4 anni, art. 8.7) indica la data dell’ultima elezione in{' '}
              <Link className="text-primary" href="/admin/riunioni/impostazioni">
                Modello e mandato
              </Link>
              .
            </p>
          )}
        </Card>
      </div>
    </AdminPage>
  );
}
