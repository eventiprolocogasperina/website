import { ArrowRight, CalendarClock, CheckCircle2, Gavel, ScanLine, Store, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';
import { AdminPage } from '@/components/admin/shell/AdminPage';
import { EditionDot } from '@/components/admin/shell/EditionDot';
import { SiteStatusCard } from '@/components/admin/shell/SiteStatusCard';
import { TODO_ICONS } from '@/components/admin/shell/todo-icons';
import { BarList } from '@/components/admin/stats/Charts';
import { Badge, ButtonLink, Card, cn, focusRing, PageHeader, Skeleton, Stat, StatusBadge, Timeline } from '@/components/ui';
import { formatDate, formatDateTime, formatRelative, romeDateKey } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { BODY_LABELS } from '@/lib/riunioni/statuto';
import { editionsPulse, membersOverview, ordersLastWeek } from '@/server/admin/overview';
import { getAgenda, getTodo } from '@/server/admin/todo';
import { getAdminCtx } from '@/server/auth/context';
import { can, editionPermissions } from '@/server/auth/permissions';
import { AUDIT_ACTION_LABELS, listAudit } from '@/server/domain/audit';
import { listEditions } from '@/server/domain/editions';
import { ACTIVE_STATUSES } from '@/server/domain/editions/types';
import { netByEdition } from '@/server/domain/stats';

export const metadata = { title: 'Panoramica' };

const linkClass = cn('rounded text-label text-primary hover:underline', focusRing);
const rowClass = cn('flex items-center gap-3 px-4 py-3 hover:bg-surface-sunken', focusRing);

type AgendaRow = { key: string; day: string; title: string; detail: string; href: string; kind: 'edition' | 'meeting' | 'deadline'; late?: boolean };

/**
 * Panoramica dell'associazione (§10.3): numeri chiave, cosa c'è da fare, agenda (edizioni, riunioni,
 * scadenze dello statuto), edizioni attive, soci, incassi della stagione, attività e stato del sito.
 * Ogni riquadro compare solo a chi ha il permesso per la sezione a cui porta.
 */
export default async function AdminHomePage() {
  const ctx = (await getAdminCtx())!;
  const now = new Date();
  const today = romeDateKey(now);
  const editions = (await listEditions()).filter((e) => editionPermissions(ctx, e.slug).length > 0);
  const readable = editions.filter((e) => can(ctx, 'orders.read', { edition: e.slug }));
  const active = editions.filter((e) => ACTIVE_STATUSES.includes(e.status));
  const season = readable.filter((e) => e.startsOn?.startsWith(today.slice(0, 4)));
  const members = can(ctx, 'members.manage');

  const [todo, net, week, soci, agenda, pulse, recent] = await Promise.all([
    getTodo(ctx, editions, now),
    netByEdition(season.map((e) => e.id)),
    readable.length ? ordersLastWeek(readable.map((e) => e.id), now) : null,
    members ? membersOverview(now) : null,
    members ? getAgenda() : null,
    editionsPulse(active.map((e) => e.id)),
    can(ctx, 'audit.read') ? listAudit(ctx, {}).then((r) => r.rows.slice(0, 8)) : Promise.resolve(null),
  ]);

  const seasonRows = season.map((e) => ({ label: e.title, value: net.get(e.id) ?? 0 })).sort((a, b) => b.value - a.value);
  const seasonTotal = seasonRows.reduce((sum, r) => sum + r.value, 0);

  const upcoming = editions
    .filter((e) => e.startsOn && (e.endsOn ?? e.startsOn) >= today && e.status !== 'archived' && e.status !== 'concluded')
    .sort((a, b) => a.startsOn!.localeCompare(b.startsOn!));
  const next = upcoming[0];

  const agendaRows: AgendaRow[] = [
    ...upcoming.slice(0, 4).map((e) => ({ key: `e-${e.slug}`, day: e.startsOn!, title: e.title, detail: e.endsOn && e.endsOn !== e.startsOn ? `fino al ${formatDate(e.endsOn, 'short')}` : 'Edizione', href: `/admin/e/${e.slug}`, kind: 'edition' as const })),
    ...(agenda?.upcoming ?? []).map((m) => ({ key: `m-${m.id}`, day: romeDateKey(m.startsAt), title: m.title, detail: `${BODY_LABELS[m.body]} · ${formatDateTime(m.startsAt)}`, href: `/admin/riunioni/${m.id}`, kind: 'meeting' as const })),
    ...(agenda?.obligations ?? []).map((o) => ({ key: `o-${o.key}`, day: o.due, title: o.title, detail: `Scadenza · ${o.article}`, href: '/admin/riunioni', kind: 'deadline' as const, late: o.due < today })),
  ]
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(0, 8);

  const weekDelta = week && week.previous > 0 ? Math.round(((week.current - week.previous) / week.previous) * 100) : null;
  const anyOpenRegister = [...pulse.values()].some((p) => p.openRegisters > 0);

  return (
    <AdminPage>
      <PageHeader
        title="Panoramica"
        subtitle="Pro Loco Gasperina"
        secondaryActions={
          <ButtonLink href="/scanner" variant="secondary">
            <ScanLine size={16} aria-hidden /> Scanner
          </ButtonLink>
        }
        primaryAction={
          <ButtonLink href="/cassa">
            <Store size={16} aria-hidden /> Apri la cassa
          </ButtonLink>
        }
      />

      {(season.length > 0 || week || soci) && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {season.length > 0 && <Stat label={`Incassato ${today.slice(0, 4)}`} value={formatMoney(seasonTotal)} help={`${season.length} ${season.length === 1 ? 'edizione' : 'edizioni'}, netto rimborsi`} />}
          {week && (
            <Stat
              label="Ordini ultimi 7 giorni"
              value={week.current}
              delta={weekDelta !== null ? `${weekDelta > 0 ? '+' : ''}${weekDelta}%` : undefined}
              trend={weekDelta === null || weekDelta === 0 ? 'flat' : weekDelta > 0 ? 'up' : 'down'}
              help={`${week.previous} nei 7 giorni prima`}
            />
          )}
          {soci && <Stat label={`Soci in regola ${soci.year}`} value={soci.inGoodStanding} help={soci.toRenew > 0 ? `${soci.toRenew} da rinnovare su ${soci.admitted}` : `${soci.admitted} ${soci.admitted === 1 ? 'socio' : 'soci'} nel libro`} />}
          {soci && <Stat label="Domande da valutare" value={soci.applied} help={soci.awaitingPayment > 0 ? `${soci.awaitingPayment} in attesa della quota` : 'nessuna in attesa della quota'} />}
        </div>
      )}

      {next && (
        <Link href={`/admin/e/${next.slug}`} className={cn('flex items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm hover:bg-surface-sunken', focusRing)}>
          <CalendarClock size={24} aria-hidden className="shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block text-label text-muted">Prossima edizione</span>
            <span className="block truncate text-section font-semibold text-fg">{next.title}</span>
            <span className="block text-label text-muted">{formatDate(next.startsOn!)}</span>
          </span>
          <StatusBadge status={next.status} />
        </Link>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card title="Da fare" description={todo.items.length ? `${todo.total} ${todo.total === 1 ? 'cosa' : 'cose'} da sistemare` : undefined} flush>
          {todo.items.length === 0 ? (
            <p className="flex items-center gap-2 px-4 py-6 text-body text-muted">
              <CheckCircle2 size={18} aria-hidden className="text-success" /> Niente da fare. Ottimo lavoro.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {todo.items.map((item) => {
                const Icon = TODO_ICONS[item.icon];
                return (
                  <li key={item.key}>
                    <Link href={item.href} className={cn(rowClass, 'text-body text-fg')}>
                      <Icon size={18} aria-hidden className={cn('shrink-0', item.urgent ? 'text-danger' : 'text-muted')} />
                      <span className={cn('flex-1', item.urgent && 'text-danger')}>{item.text}</span>
                      <ArrowRight size={16} aria-hidden className="text-subtle" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Agenda" actions={members ? <Link href="/admin/riunioni" className={linkClass}>Riunioni</Link> : undefined} flush>
          {agendaRows.length === 0 ? (
            <p className="px-4 py-6 text-body text-muted">Nessun appuntamento in vista.</p>
          ) : (
            <ul className="divide-y divide-border">
              {agendaRows.map((r) => (
                <li key={r.key}>
                  <Link href={r.href} className={rowClass}>
                    <span className={cn('flex w-12 shrink-0 flex-col items-center rounded-lg border py-1 leading-tight', r.late ? 'border-danger text-danger' : 'border-border text-fg')}>
                      <span className="text-caption uppercase">{new Intl.DateTimeFormat('it-IT', { month: 'short', timeZone: 'UTC' }).format(new Date(`${r.day}T12:00:00Z`)).replace('.', '')}</span>
                      <span className="text-section font-semibold tabular-nums">{Number(r.day.slice(8, 10))}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-medium text-fg">{r.title}</span>
                      <span className="block truncate text-label text-muted">{r.detail}</span>
                    </span>
                    {r.kind === 'meeting' && <Gavel size={16} aria-hidden className="shrink-0 text-subtle" />}
                    {r.kind === 'deadline' && <Badge tone={r.late ? 'danger' : 'warning'}>{r.late ? 'Scaduta' : 'Scadenza'}</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card
          title="Edizioni attive"
          description={anyOpenRegister ? 'Ci sono casse aperte in questo momento' : undefined}
          actions={<Link href="/admin/edizioni" className={linkClass}>Tutte</Link>}
          flush
        >
          {active.length === 0 ? (
            <p className="px-4 py-6 text-body text-muted">Nessuna edizione in vendita o in corso.</p>
          ) : (
            <ul className="divide-y divide-border">
              {active.map((e) => {
                const p = pulse.get(e.id);
                const ratio = p?.capacity ? Math.min(1, p.sold / p.capacity) : null;
                return (
                  <li key={e.slug}>
                    <Link href={`/admin/e/${e.slug}`} className={rowClass}>
                      <EditionDot dot={e.dot} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body font-medium text-fg">{e.title}</span>
                        <span className="block text-label text-muted">
                          {[e.startsOn && formatDate(e.startsOn), p && (p.capacity ? `${p.sold} su ${p.capacity} posti` : `${p.sold} biglietti`)].filter(Boolean).join(' · ')}
                        </span>
                        {ratio !== null && (
                          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
                            <span className={cn('block h-full rounded-full', ratio >= 0.9 ? 'bg-warning' : 'bg-primary')} style={{ width: `${Math.round(ratio * 100)}%` }} />
                          </span>
                        )}
                      </span>
                      {p && p.openRegisters > 0 && <Badge tone="success">{p.openRegisters === 1 ? 'Cassa aperta' : `${p.openRegisters} casse aperte`}</Badge>}
                      <StatusBadge status={e.status} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {soci ? (
          <Card title="Soci" description={`${soci.inGoodStanding} in regola per il ${soci.year}`} actions={<Link href="/admin/soci" className={linkClass}>Libro soci</Link>} flush>
            {soci.latest.length === 0 ? (
              <p className="px-4 py-6 text-body text-muted">Ancora nessun socio. Le domande arrivano da /iscriviti.</p>
            ) : (
              <ul className="divide-y divide-border">
                {soci.latest.map((m) => (
                  <li key={m.id}>
                    <Link href="/admin/soci" className={rowClass}>
                      <UserPlus size={18} aria-hidden className="shrink-0 text-muted" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body font-medium text-fg">{m.name}</span>
                        <span className="block text-label text-muted">{m.status === 'applied' ? 'Domanda' : 'Ammesso'} {formatRelative(m.at, now)}</span>
                      </span>
                      {m.status === 'applied' && <Badge tone="warning">Da valutare</Badge>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : (
          season.length > 0 && (
            <Card title={`Stagione ${today.slice(0, 4)}`} description={`Incassato netto: ${formatMoney(seasonTotal)}`}>
              <BarList rows={seasonRows} format={formatMoney} />
            </Card>
          )
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="flex min-w-0 flex-col gap-4">
          {soci && season.length > 0 && (
            <Card title={`Stagione ${today.slice(0, 4)}`} description={`Incassato netto: ${formatMoney(seasonTotal)}`}>
              <BarList rows={seasonRows} format={formatMoney} />
            </Card>
          )}
          {can(ctx, 'settings.manage') && (
            <Suspense fallback={<Card title="Stato del sito"><Skeleton className="h-24" /></Card>}>
              <SiteStatusCard />
            </Suspense>
          )}
        </div>
        {recent && (
          <Card title="Attività recente" actions={<Link href="/admin/sistema/registro" className={linkClass}>Registro</Link>}>
            {recent.length === 0 ? (
              <p className="text-body text-muted">Ancora nessuna attività.</p>
            ) : (
              <Timeline
                items={recent.map((r) => ({
                  id: r.id,
                  title: `${AUDIT_ACTION_LABELS[r.action] ?? r.action}${r.edition ? ` · ${editions.find((e) => e.slug === r.edition)?.title ?? r.edition}` : ''}`,
                  time: formatRelative(r.at, now),
                  actor: r.actor,
                }))}
              />
            )}
          </Card>
        )}
      </div>
    </AdminPage>
  );
}
